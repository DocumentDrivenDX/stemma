import { afterAll } from "bun:test";
import { removeTemporaries } from "./helpers.ts";

afterAll(removeTemporaries);
