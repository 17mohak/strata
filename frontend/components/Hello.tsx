import Link from "next/link";

/** What the home page says before the deck is on the table, and all it says where scripts do not run. Google's app check and search engines read this. */
export function Hello() {
  return (
    <main className="table hello">
      <div>
        <h1>Strata</h1>
        <p>A stem deck in your browser. Drop in a song, crack it into drums, bass, vocals and other, and play it like a piece of hardware.</p>
        <nav><Link href="/about">About Strata</Link> <Link href="/privacy">Privacy policy</Link> <Link href="/terms">Terms</Link></nav>
      </div>
    </main>
  );
}

/** The same links, always there on the deck itself. */
export const SmallPrint = () => <nav className="smallprint" aria-label="About this site"><Link href="/about">About</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link></nav>;
