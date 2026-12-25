// A signal request is not an exit. Keep the profile until this ChildProcess
// has stopped writing to it. Never signal by name or search for other PIDs.
export async function stopHeadless(child, graceMs = 5000, forceMs = 2000) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve, reject) => {
    let timer;
    function finish(error) {
      clearTimeout(timer);
      child.off('exit', exited);
      child.off('error', finish);
      if (error) reject(error);
      else resolve();
    }
    function exited() { finish(); }
    child.once('exit', exited);
    child.once('error', finish);
    timer = setTimeout(() => {
      timer = setTimeout(() => finish(new Error('Headless browser has not exited. Keeping its profile.')), forceMs);
      try { child.kill('SIGKILL'); } catch (error) { finish(error); }
    }, graceMs);
    try { child.kill('SIGTERM'); } catch (error) { finish(error); }
  });
}
