import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { QueryError } from "./Errors.ts";
import { LeadRow, ReportRequestRow } from "./Rows.ts";
import { changed, makeDatabase, type DatabaseServices } from "./Sql.ts";
import { type InvalidEmailAddress, keyOrNone, parseAddress } from "./Addresses.ts";

/** The input of `findOrCreate`. The caller validates the e-mail address. */
export interface LeadInput {
  readonly email: string;
  readonly companyName?: string | null | undefined;
  readonly source?: string | undefined;
}

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const random = yield* SecureRandom.SecureRandom;
  const { sql } = db;

  const byEmail = (email: string) => sql`SELECT * FROM leads WHERE email_key = ${keyOrNone(email)}`;

  /**
   * Finds the lead by the key of its e-mail address, or creates it with the
   * entered form. A company name fills an empty name of an unverified lead.
   * One batch: the unique index on `email_key` decides a race.
   * Port of `Leads.find_or_create_lead/1`.
   */
  const findOrCreate = (
    input: LeadInput,
  ): Effect.Effect<
    { readonly lead: LeadRow; readonly created: boolean },
    QueryError | InvalidEmailAddress
  > =>
    Effect.gen(function* () {
      const address = yield* parseAddress(input.email);
      const company = input.companyName ?? null;
      const id = yield* random.uuidV4();
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.batch("leads.findOrCreate", [
        sql`INSERT INTO leads (id, email, email_key, company_name, source, inserted_at, updated_at)
            VALUES (${id}, ${address.entered}, ${address.key}, ${company}, ${input.source ?? "isagentready"},
              ${now}, ${now})
            ON CONFLICT (email_key) DO NOTHING RETURNING id`,
        sql`UPDATE leads SET company_name = ${company}, updated_at = ${now}
            WHERE email_key = ${address.key} AND email_verified_at IS NULL AND company_name IS NULL
              AND ${company} IS NOT NULL`,
        byEmail(address.key),
      ]);
      const lead = yield* db.decodeOne("leads.findOrCreate", LeadRow, results[2]);
      return { lead, created: changed(results[0]) === 1 };
    });

  /** Port of `Leads.get_lead/1`. */
  const get = (id: string): Effect.Effect<Option.Option<LeadRow>, QueryError> =>
    db.first("leads.get", LeadRow, sql`SELECT * FROM leads WHERE id = ${id}`);

  /** Port of `Leads.get_lead_by_email/1`. The match uses the key of the address. */
  const getByEmail = (email: string): Effect.Effect<Option.Option<LeadRow>, QueryError> =>
    db.first("leads.getByEmail", LeadRow, byEmail(email));

  /**
   * Sets `email_verified_at` once. A verified lead keeps its first time.
   * Port of the private `verify_lead/1`.
   */
  const markVerified = (id: string): Effect.Effect<Option.Option<LeadRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "leads.markVerified",
        LeadRow,
        sql`UPDATE leads SET email_verified_at = coalesce(email_verified_at, ${now}),
              updated_at = CASE WHEN email_verified_at IS NULL THEN ${now} ELSE updated_at END
            WHERE id = ${id} RETURNING *`,
      );
    });

  /** Sets `unsubscribed_at`. Port of `Leads.unsubscribe/1` after the token check. */
  const unsubscribe = (id: string): Effect.Effect<Option.Option<LeadRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "leads.unsubscribe",
        LeadRow,
        sql`UPDATE leads SET unsubscribed_at = ${now}, updated_at = ${now} WHERE id = ${id} RETURNING *`,
      );
    });

  /** Verify the lead only while the same batch can return the matching pending request. */
  const verifyRequest = (
    leadId: string,
    requestId: string,
  ): Effect.Effect<Option.Option<ReportRequestRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const request = sql`SELECT * FROM report_requests WHERE id = ${requestId}
        AND lead_id = ${leadId} AND status = 'pending'`;
      const rows = yield* db.batch("leads.verifyRequest", [
        sql`UPDATE leads SET email_verified_at = ${now}, updated_at = ${now}
            WHERE id = ${leadId} AND email_verified_at IS NULL AND EXISTS (${request})`,
        request,
      ]);
      return yield* Effect.map(
        db.decodeAll("leads.verifyRequest", ReportRequestRow, rows[1]),
        Arr.head,
      );
    });

  return { verifyRequest, findOrCreate, get, getByEmail, markVerified, unsubscribe } as const;
});

/** Leads: the people who request a report. Port of `Isagentready.Leads`. */
export class Leads extends Context.Service<Leads, Effect.Success<typeof make>>()(
  "@isagentready/db/Leads",
) {
  static readonly layer: Layer.Layer<Leads, never, DatabaseServices> = Layer.effect(Leads, make);
}

/** A lead can receive e-mail when it did not unsubscribe. Port of `email_opted_in?/1`. */
export const emailOptedIn = (lead: LeadRow): boolean => lead.unsubscribed_at === null;

/** Port of `email_verified?/1`. */
export const emailVerified = (lead: LeadRow): boolean => lead.email_verified_at !== null;
