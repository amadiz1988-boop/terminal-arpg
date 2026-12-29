// Local device resources only. Upload admission and game results remain with the caller.
// iPhone：麥克風開過之後，只要還有聲音在響（背景音樂），iOS 就停在「通話」模式，聲音變小、從聽筒出來（WebKit bug 295889）。
// 錄音時明講「錄放」，收掉時明講「播放」，其他裝置再還給原本的設定。沒有 navigator.audioSession 的瀏覽器什麼都不做。
let before = null;
const talking = on => {
  const session = globalThis.navigator?.audioSession;
  if (!session) return;
  if (on) {before ??= session.type; session.type = 'play-and-record';}
  else if (before !== null) {session.type = 'playback'; if (!globalThis.window?.roMediaVolume) session.type = before; before = null;} // iPhone 留在「播放」，之後由 media-volume.js 照有沒有聲音在響決定
};
export const stopTracks = stream => {
  for (const track of stream.getTracks()) {try {track.stop();} catch {}}
  talking(false);
};

export async function acquireMicrophone(getUserMedia, deadline) {
  let request;
  talking(true);
  try {
    return await deadline.load(() => (request = Promise.resolve().then(getUserMedia)));
  } catch (error) {
    // getUserMedia has no abort contract; a late grant still belongs to this attempt.
    talking(false);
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
