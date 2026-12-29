import Link from "next/link";
import styles from "./Leaflet.module.css";

/** The pages with words on them: a printed leaflet on the deck's leather. Plain HTML, so that search engines and Google's app check can read it. */
export function Leaflet({ title, dated, children }: { title: string; dated?: string; children: React.ReactNode }) {
  return (
    <div className={styles.table}>
      <article className={styles.paper}>
        <header>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon-192.png" alt="" width={56} height={56} />
          <p><Link href="/about">Strata</Link></p>
          <Link className={styles.open} href="/">Open the deck</Link>
        </header>
        <h1>{title}</h1>
        {dated && <p className={styles.dated}>Last changed on {dated}</p>}
        {children}
        <footer><Link href="/about">About</Link> <Link href="/privacy">Privacy</Link> <Link href="/terms">Terms</Link> <a href="mailto:hey@mohak.codes">hey@mohak.codes</a></footer>
      </article>
    </div>
  );
}
