/** Which parts of the popup show, from the tracker view and the desktop app's status. Kept free
 * of the DOM so the Node tests cover every state. */

/** @typedef {{linked:boolean,current:{domain:string|null,status:string}}} PopupView */

/**
 * @param {PopupView} view
 * @param {{ok:boolean}|null} status null while the status check is still running
 * @param {boolean} justLinked this popup linked the browser a moment ago
 */
export function popupState(view, status, justLinked) {
  const reachable = status?.ok === true;
  const { linked } = view;
  /** Not linked, the app answers: the popup is about linking. */
  const pairing = !linked && reachable;
  const standalone = status !== null && !reachable;
  let badge = 'Not linked';
  if (linked) badge = status === null || reachable ? 'Linked' : 'Linked · app closed';
  return {
    badge,
    badgeLinked: linked && reachable,
    pairing,
    /** "Counting already": this site's time waits in the browser until it's linked. */
    counting: pairing && view.current.domain !== null && view.current.status === 'tracking',
    siteCard: !pairing,
    today: !pairing,
    justLinked: linked && justLinked,
    linkedNote: linked && reachable && !justLinked,
    standalone,
    standaloneText: linked
      ? "The desktop app isn't running, so site time stays in this browser for now. It's sent over once the app opens."
      : "The desktop app isn't running, so site time stays in this browser for now (30 days). It's sent over once you link the app.",
    downloadFooter: !standalone,
    unlink: linked,
  };
}
