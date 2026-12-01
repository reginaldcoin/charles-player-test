// The build version shown on the start screen. Sourced from the project
// package.json so a version bump there is the only edit a release needs.
import pkg from "../../package.json";

export const APP_VERSION = `V${pkg.version}`;
