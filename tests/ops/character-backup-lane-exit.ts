// Vitest runs each file in a worker whose exit code never reaches the parent, and
// the parent only sets its own exit code when a test fails. The low-memory lane
// records itself on the task; this parent teardown turns that into exit 75.
type LaneTask = { meta?: { perfLaneInvalid?: boolean }; tasks?: LaneTask[] };
type LaneProject = { vitest?: { state?: { filesMap?: Map<string, { tasks?: LaneTask[] }[]> } } };

const marked = (tasks: LaneTask[] = []): boolean => tasks.some(task => task.meta?.perfLaneInvalid === true || marked(task.tasks));

export default function setup(project: LaneProject) {
  return () => {
    const files = [...(project.vitest?.state?.filesMap?.values() ?? [])];
    const lowMemory = files.some(group => group.some(file => marked(file.tasks)));
    if (lowMemory && process.exitCode !== 1) {
      console.error('PERF_LANE_INVALID:LOW_MEMORY');
      process.exitCode = 75;
    }
  };
}
