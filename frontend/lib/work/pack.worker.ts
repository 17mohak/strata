/** Makes a crate song small enough to send: its four layers as Opus, off the page's own thread. */
import { AudioSample, AudioSampleSource, BufferTarget, Output, WebMOutputFormat } from "mediabunny";
import { SAMPLE_RATE, STEMS } from "../engine/types.ts";
import { getSong, loadLayer } from "../state/library.ts";
import { pack, type Parcel } from "../state/parcel.ts";

const BITRATE = 128_000, PIECE = SAMPLE_RATE;

async function shrink([left, right]: [Int16Array, Int16Array]) {
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() }), source = new AudioSampleSource({ codec: "opus", bitrate: BITRATE });
  output.addAudioTrack(source);
  await output.start();
  for (let at = 0; at < left.length; at += PIECE) {
    const n = Math.min(PIECE, left.length - at), data = new Int16Array(n * 2);
    data.set(left.subarray(at, at + n));
    data.set(right.subarray(at, at + n), n);
    const sample = new AudioSample({ data, format: "s16-planar", numberOfChannels: 2, sampleRate: SAMPLE_RATE, timestamp: at / SAMPLE_RATE });
    await source.add(sample);
    sample.close();
  }
  await output.finalize();
  return new Uint8Array(output.target.buffer!);
}

self.onmessage = async ({ data: id }: MessageEvent<string>) => {
  try {
    const song = await getSong(id), layers = {} as Parcel["layers"];
    let frames = 0;
    if (!song) throw new Error("The song has left the crate.");
    for (const s of STEMS) {
      const pcm = await loadLayer(id, s);
      frames = pcm[0].length;
      layers[s] = await shrink(pcm);
    }
    self.postMessage({ file: pack({ frames, relief: song.analysis.relief, layers }) });
  } catch (e) {
    self.postMessage({ problem: (e as Error).message });
  }
};
