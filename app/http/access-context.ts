import { createContext } from "react-router";
import type { AccessContext } from "../domain/records";

export const accessContext = createContext<AccessContext>();
