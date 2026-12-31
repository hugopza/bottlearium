/** Set by vite.config.js: whether the privacy and terms pages are published, as they need to say who is responsible. */
declare const __LEGAL__: boolean;
export const hasLegal = __LEGAL__;

/** `aside`: in another tab, so that nothing that was being written is lost. */
export function LegalLinks({ aside }: { aside?: boolean }) {
  const target = aside ? '_blank' : undefined;
  return <><a href="/privacitat" target={target}>Privacitat</a> · <a href="/condicions" target={target}>Condicions</a></>;
}
