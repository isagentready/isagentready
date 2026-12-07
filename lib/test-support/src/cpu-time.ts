/**
 * CPU time of the current thread, in milliseconds. A test that bounds the
 * cost of a function reads this clock and not the wall clock: the load of
 * other processes on the machine stretches wall time many times over, but
 * changes the CPU time of this thread much less (measured: the median about
 * 2 times, the worst of 9 runs about 4 times, with 14 busy loops on 10 cores).
 */
export const cpuNow = (): number => {
  const usage = process.threadCpuUsage();
  return (usage.user + usage.system) / 1000;
};
