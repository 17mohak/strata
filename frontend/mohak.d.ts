// The visit counter at https://mohak.codes/t.js. Absent until that script has loaded.
interface Window {
  mohakTrack?: (action: string) => void;
}
