import type { AudioInput } from './types';

// Call processing (echo cancellation, noise suppression, AGC) is tuned for a phone at the mouth;
// at a table it smears far-field speech, so it is turned off and the server normalises levels.
const CONSTRAINTS: MediaStreamConstraints = {
  audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
};

/** Opens the microphone at the device's native rate. Must be called from a user gesture (iOS). */
export async function openMicrophone(workletUrl = new URL('capture-worklet.js', document.baseURI).href): Promise<AudioInput> {
  const stream = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);
  const context = new AudioContext();
  try {
    await context.audioWorklet.addModule(workletUrl);
    if (context.state === 'suspended') await context.resume();
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    void context.close();
    throw err;
  }
  return wire(stream, context);
}

function wire(stream: MediaStream, context: AudioContext): AudioInput {
  const source = context.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(context, 'nunchi-capture', { numberOfOutputs: 0 });
  source.connect(node);
  let onFrame: (frame: Int16Array) => void = () => undefined;
  let onInterrupt: (reason: string) => void = () => undefined;
  node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => onFrame(new Int16Array(event.data));
  const track = stream.getAudioTracks()[0];
  if (track) {
    track.onended = () => onInterrupt('ended');
    track.onmute = () => onInterrupt('muted'); // iOS: a call or Siri took the microphone
  }
  // iOS reports a non-standard 'interrupted' state; anything but running means no audio is arriving.
  context.onstatechange = () => {
    if (context.state !== 'running') onInterrupt(String(context.state));
  };
  return {
    sampleRate: context.sampleRate,
    onFrame: (callback) => (onFrame = callback),
    onInterrupt: (callback) => (onInterrupt = callback),
    stop() {
      onInterrupt = () => undefined;
      stream.getTracks().forEach((t) => t.stop());
      source.disconnect();
      node.port.onmessage = null;
      void context.close();
    },
  };
}
