// Local device resources only. Upload admission and game results remain with the caller.
const stopTracks = stream => {
  for (const track of stream.getTracks()) {try {track.stop();} catch {}}
};

export async function acquireMicrophone(getUserMedia, deadline) {
  let request;
  try {
    return await deadline.load(() => (request = Promise.resolve().then(getUserMedia)));
  } catch (error) {
    // getUserMedia has no abort contract; a late grant still belongs to this attempt.
    void request?.then(stopTracks, () => {});
    throw error;
  }
}

export function createRecorder(Recorder, stream, options) {
  try {return new Recorder(stream, options);}
  catch (error) {stopTracks(stream); throw error;}
}

export function bindRecording(recording, stream, {signals, onRelease, onMissingStop}) {
  let released = false, finished = false, stopping = false, endTimer;
  const release = () => {
    if (released) return;
    released = true;
    for (const signal of signals) signal.removeEventListener('abort', stop);
    stopTracks(stream);
    onRelease();
  };
  const finish = () => {
    if (finished) return false;
    finished = true;
    clearTimeout(endTimer);
    recording.onstop = recording.ondataavailable = recording.onerror = null;
    release();
    return true;
  };
  const missingStop = () => {if (finish()) onMissingStop();};
  const stop = () => {
    if (stopping || finished) return;
    stopping = true;
    // Device stop is asynchronous. Release the mic now; never invent a successful clip.
    endTimer = setTimeout(missingStop, 12_000);
    try {if (recording.state === 'recording') recording.stop();}
    catch {missingStop();}
    finally {release();}
  };
  for (const signal of signals) signal.addEventListener('abort', stop, {once: true});
  recording.onerror = missingStop;
  return {stop, finish};
}
