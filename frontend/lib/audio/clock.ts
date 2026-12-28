/**
 * The audio thread works ahead in lumps as long as its buffer, so the position it reports moves in steps. Pictures need it to flow:
 * this runs on at the current speed between reports, leans gently towards them, and jumps when the music jumps.
 */
export class Flow {
  private at = 0;
  private last = -1;

  read(reported: number, rate: number, now: number): number {
    const dt = (now - this.last) / 1000;
    if (this.last < 0 || dt > 0.5 || Math.abs(rate) < 0.02 || Math.abs(reported - this.at) > 0.25) this.at = reported;
    else if (dt > 0) {
      this.at += rate * dt;
      this.at += (reported - this.at) * (1 - Math.exp(-dt * 2.5));
    }
    this.last = now;
    return this.at;
  }
}
