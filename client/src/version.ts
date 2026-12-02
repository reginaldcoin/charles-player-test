// The build version shown on the start screen. Sourced from the project
// package.json so a version bump there is the only edit a release needs.
// Shown as major.minor: the era and the ship day, V3.1 style.
import pkg from "../../package.json";

const [major = "0", minor = "0"] = pkg.version.split(".");
export const APP_VERSION = `V${major}.${minor}`;
