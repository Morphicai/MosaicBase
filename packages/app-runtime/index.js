"use strict";

/** The build reads the declaration; importing it never starts a network request. */
exports.defineApp = definition => definition;

/** An explicit factory preserves its initialization and disposal behavior. */
exports.defineSdk = definition => {
  if (typeof definition === "function") return definition;
  if (!definition || typeof definition !== "object" || Array.isArray(definition)) throw new TypeError("SDK methods or factory required");
  const methods = Object.entries(definition);
  if (methods.some(([, method]) => typeof method !== "function")) throw new TypeError("SDK members must be methods");
  return context => Object.fromEntries(methods.map(([name, method]) => [name, (...args) => method(context, ...args)]));
};
