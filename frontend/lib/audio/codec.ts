/** Unpack and decode a sound file with the browser's own codec. Loaded only when decodeAudioData refuses. Null if the codec is missing too.
 *  A module of its own, because the bundler gives a library that is imported on the spot two copies that do not know each other. */
import { ALL_FORMATS, AudioSampleSink, BufferSource, Input } from "mediabunny";

export async function decodeByCodec(to: number, copy: ArrayBuffer): Promise<[Float32Array, Float32Array] | null> {
  const track = await new Input({ formats: ALL_FORMATS, source: new BufferSource(copy) }).getPrimaryAudioTrack();
  if (!track || !(await track.canDecode())) return null;
  const seconds = await track.computeDuration(), offline = new OfflineAudioContext(2, Math.ceil(seconds * to) + 1, to);
  // Collected at the codec's own rate, then brought to the deck's rate in one pass so that no seams appear.
  const rate = track.sampleRate, own = [0, 1].map(() => new Float32Array(Math.ceil(seconds * rate) + rate));
  for await (const s of new AudioSampleSink(track).samples()) {
    const at = Math.round(s.timestamp * rate), skip = Math.max(0, -at);
    for (let c = 0; c < 2; c++) {
      const x = new Float32Array(s.numberOfFrames);
      s.copyTo(x, { planeIndex: Math.min(c, s.numberOfChannels - 1), format: "f32-planar" });
      own[c].set(x.subarray(skip, skip + Math.max(0, own[c].length - at - skip)), at + skip);
    }
    s.close();
  }
  const buffer = offline.createBuffer(2, own[0].length, rate), node = offline.createBufferSource();
  own.forEach((x, c) => buffer.copyToChannel(x, c));
  node.buffer = buffer;
  node.connect(offline.destination);
  node.start();
  const out = await offline.startRendering();
  return [out.getChannelData(0), out.getChannelData(1)];
}
