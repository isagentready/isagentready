import * as Cloudflare from "@alchemy.run/cloudflare";

/** The API Worker and the site clock both send jobs to this queue. */
export const MonitoringJobsQueue = Cloudflare.Queues.Queue("MonitoringJobs");
