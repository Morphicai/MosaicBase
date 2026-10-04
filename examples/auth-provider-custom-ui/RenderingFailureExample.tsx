'use client';
import { useState } from 'react';

/** Deliberate developer example: verify the host survives a supplier rendering failure. */
export function RenderingFailureExample() {
  const [failed, setFailed] = useState(false);
  if (failed) throw new Error('Demonstration supplier rendering failure');
  return <button type="button" onClick={() => setFailed(true)}>Simulate component failure</button>;
}
