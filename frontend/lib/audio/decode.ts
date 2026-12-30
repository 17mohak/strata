type Sides = [Float32Array, Float32Array];

export const mute = (sides: Sides) => {
  for (const x of sides) for (let i = 0; i < x.length; i++) if (x[i] !== 0) return false;
  return true;
};
/** Decode an Opus file. Browsers that play Opus but refuse the file around it, or make silence of it, get a second way, through their own codec. */
export async function decode(ctx: BaseAudioContext, file: ArrayBuffer): Promise<Sides> {
  const copy = file.slice(0); // decodeAudioData empties what it is given
  let first: Sides | null = null, refused: unknown;
  try {
    const b = await ctx.decodeAudioData(file);
    first = [b.getChannelData(0), b.getChannelData(Math.min(1, b.numberOfChannels - 1))];
    // Opus writes silence in very few bytes, so a file of some size has something in it.
    if (!mute(first) || copy.byteLength < first[0].length / 10) return first;
  } catch (e) {
    refused = e;
  }
  const { decodeByCodec } = await import("./codec.ts");
  const second = await decodeByCodec(ctx.sampleRate, copy).catch(() => null);
  if (second ?? first) return (second ?? first)!;
  throw refused;
}
