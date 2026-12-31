import { SETUPS } from "./claims.ts";
import { newName } from "./names.ts";

/** Prints a name: node experiment/new-name.ts <setup> <repeat> */
const setup = SETUPS.find((one) => one === Number(process.argv[2]));
const repeat = Number(process.argv[3]);
if (!setup || !(Number.isInteger(repeat) && repeat >= 1 && repeat <= 9)) throw new Error("needs a setup from 1 to 4 and a repeat from 1 to 9");
console.log(newName(setup, repeat));
