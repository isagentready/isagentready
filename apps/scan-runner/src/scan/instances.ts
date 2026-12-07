/**
 * The highest number of scans at the same time: the slots of the scanner
 * queue of the API. The Elixir scanning queue also ran 4 scans at the same
 * time.
 */
export const SCAN_RUNNER_SLOTS = 4;

/**
 * The highest number of container instances. Each scan has its own instance.
 * The instance of a finished scan can still stop when the queue gives its
 * slot to the next scan. Without room for that instance, the next scan gets
 * "There is no container instance that can be provided to this Durable
 * Object", and its workflow step runs again.
 */
export const SCAN_RUNNER_MAX_INSTANCES = SCAN_RUNNER_SLOTS + 2;
