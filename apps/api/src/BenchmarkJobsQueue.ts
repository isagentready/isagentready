import * as Cloudflare from "@alchemy.run/cloudflare";

/** The benchmark cron sweep and consumer both send rescan jobs to this queue. */
export const BenchmarkJobsQueue = Cloudflare.Queues.Queue("BenchmarkJobs");
