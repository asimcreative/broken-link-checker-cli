// Runs async tasks with a concurrency cap and a minimum delay between the
// start of two tasks. Used for every network request so a crawl never
// hammers a server.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createLimiter({ concurrency = 4, delay = 0 } = {}) {
  const max = Math.max(1, Math.floor(concurrency));
  const queue = [];
  let active = 0;
  let nextStart = 0;
  let pumping = false;

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (active < max && queue.length > 0) {
        if (delay > 0) {
          const wait = nextStart - Date.now();
          if (wait > 0) await sleep(wait);
          nextStart = Date.now() + delay;
        }
        const job = queue.shift();
        active++;
        Promise.resolve()
          .then(job.fn)
          .then(job.resolve, job.reject)
          .finally(() => {
            active--;
            pump();
          });
      }
    } finally {
      pumping = false;
    }
  }

  function limit(fn) {
    return new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      pump();
    });
  }

  limit.setDelay = (ms) => {
    delay = Math.max(0, ms);
  };
  limit.stats = () => ({ active, queued: queue.length });
  return limit;
}
