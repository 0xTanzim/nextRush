import { DevError, describeThrown } from '../../errors.js';

export interface PoolOptions {
  concurrency?: number;
}

export async function runConcurrent<T>(
  tasks: (() => Promise<T>)[],
  options: PoolOptions = {}
): Promise<T[]> {
  const concurrency = options.concurrency ?? getDefaultConcurrency();
  const results: T[] = new Array<T>(tasks.length);
  let nextIndex = 0;
  let activeCount = 0;
  let error: Error | null = null;

  return new Promise<T[]>((resolve, reject) => {
    function processNext(): void {
      if (error) {
        if (activeCount === 0) reject(error);
        return;
      }

      if (nextIndex >= tasks.length && activeCount === 0) {
        resolve(results);
        return;
      }

      while (activeCount < concurrency && nextIndex < tasks.length) {
        const taskIndex = nextIndex++;
        activeCount++;

        const task = tasks[taskIndex];
        if (!task) {
          activeCount--;
          continue;
        }
        task()
          .then((result) => {
            results[taskIndex] = result;
            activeCount--;
            processNext();
          })
          .catch((err: unknown) => {
            error = err instanceof Error ? err : new DevError('DEV_TASK_FAILED', describeThrown(err));
            activeCount--;
            processNext();
          });
      }
    }

    processNext();
  });
}

function getDefaultConcurrency(): number {
  return 4;
}
