import type { AudioInput } from './types';

// Call processing (echo cancellation, noise suppression, AGC) is tuned for a phone at the mouth;
// at a table it smears far-field speech, so it is turned off and the server normalises levels.
const CONSTRAINTS: MediaStreamConstraints = {
  audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
};

// Whisper and Soniox both want 16 kHz; a third of the mobile data at 48 kHz.
const TARGET_RATE = 16000;

/** Opens the microphone at 16 kHz, keeping the native rate when it does not divide evenly.
 *  Must be called from a user gesture (iOS). */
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

/** Decimation factor that takes the native rate to 16 kHz, or 1 when it does not divide evenly. */
function decimation(rate: number): number {
  return rate > TARGET_RATE && rate % TARGET_RATE === 0 ? rate / TARGET_RATE : 1;
}

function wire(stream: MediaStream, context: AudioContext): AudioInput {
  const source = context.createMediaStreamSource(stream);
  const factor = decimation(context.sampleRate);
  const node = new AudioWorkletNode(context, 'nunchi-capture', { numberOfOutputs: 0, processorOptions: { factor } });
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
    sampleRate: context.sampleRate / factor,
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
