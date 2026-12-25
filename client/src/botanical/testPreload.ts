import { readFileSync } from "node:fs";
import { installBloodSync } from "./kernels.ts";

installBloodSync(
  readFileSync(new URL("./wasm/botanical_blood.wasm", import.meta.url)),
);
