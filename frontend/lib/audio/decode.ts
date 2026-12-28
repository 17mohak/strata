/** Decode an Opus file. Browsers that play Opus but refuse the file around it get a second way, through their own codec. */
export async function decode(ctx: BaseAudioContext, file: ArrayBuffer): Promise<[Float32Array, Float32Array]> {
  const copy = file.slice(0); // decodeAudioData empties what it is given
  try {
    const b = await ctx.decodeAudioData(file);
    return [b.getChannelData(0), b.getChannelData(Math.min(1, b.numberOfChannels - 1))];
  } catch (refused) {
    const { decodeByCodec } = await import("./codec.ts");
    const sides = await decodeByCodec(ctx.sampleRate, copy);
    if (!sides) throw refused;
    return sides;
  }
}
