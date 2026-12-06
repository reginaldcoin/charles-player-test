// Project cover art: the projects whose archive folder carries a
// cover, pushed to R2 as <Project>/cover.jpg beside the songs
// (2026-12-06). 63 of 312 projects have art in the archive; the
// rest fall back to the logo. Generated from the Drive census of
// 2026-12-06; regenerate when a letter march adds art.

const R2_BASE = "https://pub-195ce558feac44c5bd3f019b9265b6de.r2.dev/";

// Same strict percent-encoding the catalog srcs use.
function enc(seg: string): string {
  return encodeURIComponent(seg).replace(/[!'()*]/g, (c) =>
    "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
}

const PROJECTS_WITH_ART = new Set<string>([
  "AlchemizedAstro'sScienceProject <3",
  "American Gangster Version 1.0: Who Is Charles Hamilton?",
  "American Gangster Version 2.0: Where Is Charles Hamilton?",
  "An Orgasmic Sight",
  "AtariDream5",
  "Awkward3: Campus Red Carpet (Minaj Kitty)",
  "Bacharach Attacks!",
  "Blankets In Hell",
  "Boy Who Played With Barbie",
  "Camera Coolant (Egyptian Circus)",
  "Catholic Illuminati: Papal Infallibility",
  "Catholic Illuminati: V2k12",
  "Chef Salad (with S.K.E. the Heistman & Spud Mack)",
  "Chinese Laundry",
  "Chronometry",
  "Coke Whore Habits",
  "Conservative Goth",
  "Covidber-10tH",
  "Crash Landed",
  "Danger, Will Robinson!",
  "Death Of The Mixtape Rapper",
  "Death and the Downs",
  "Dripped",
  "Edge's First Mixtape (TCHE)",
  "Escape From The Dead Zone",
  "Falcon Phoenix (Special Edition)",
  "For Your Locker",
  "Forbidden Sunday",
  "Geriatric Youth",
  "Grow Wing Pains",
  "Gynophobia",
  "Happy 9th Birthday!",
  "Happy Silvalentine's Day",
  "I Always Die In Brooklyn",
  "Ill Doesn't Meen Classic (Britney Smith and Her Advice)",
  "It's Charles Hamilton",
  "Just Go!",
  "KahmenOsiris",
  "Life From Times Square",
  "Life's September",
  "LoadItCockItAimItBaby (At My 10th Grade Girlfriend's House)",
  "Man of the House",
  "Merlin's Miraclez",
  "Modern Art!",
  "Mr. Black Cat",
  "My Brain Is Alive",
  "NHF",
  "Nightmare of The Dead",
  "Normalcy",
  "ODCH",
  "Outside Looking",
  "Pet the Scorpion",
  "Please Listen To My Memo",
  "Please Listen To My Memo 4 Look Nigga (SoundCloud Deluxe)",
  "Rhapsody: Case Closed",
  "Shut Up Already!!! (3-Song Mixtape)",
  "Snap Crackle Pop",
  "Sober Karaoke",
  "Sovereignty",
  "StH (Sonic the Hamilton)",
  "Starchaser Radio",
  "Starchaser Radio 2 (louder)",
  "Substance Abuse",
]);

export function projectArtUrl(project: string): string | null {
  if (!PROJECTS_WITH_ART.has(project)) return null;
  return R2_BASE + enc(project) + "/cover.jpg";
}
