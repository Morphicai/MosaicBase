"use client";

import { createContext, type Dispatch, type SetStateAction } from "react";

export const commerceBase = "/commerce";
export type CommerceRouteApp = { appKey: string | null; apps: string[]; defaultApp?: string };
export const CommerceRouteContext =
    createContext<Dispatch<SetStateAction<CommerceRouteApp | null>> | null>(null);
