/**
 * What to say when storing a change fails, e.g. because the device is out of space. Every change
 * is one transaction, so a failed one leaves the data exactly as it was.
 */
export const couldnt = (what: string) =>
  `Couldn't ${what}. Nothing was changed. If trying again doesn't help, this device may be out of space.`;
