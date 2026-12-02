export function shouldCaptureSettingsPage(mode, { narrow = false, locale, tab = 0 }, page) {
  if (mode === "full" || narrow) return true;
  return page === 0 && (locale === undefined || (tab === 0 && /^(?:ar(?:-.+)?|zh(?:-cn)?)$/iu.test(locale)));
}

export async function visitSettingsPages(container, label, visit) {
  const view = container.ownerDocument.defaultView;
  let scrollport = container;
  while (scrollport && !(scrollport.scrollHeight > scrollport.clientHeight + 1
    && /auto|scroll|overlay/u.test(view.getComputedStyle(scrollport).overflowY))) {
    scrollport = scrollport.parentElement;
  }
  if (!scrollport) {
    await visit(0);
    return 1;
  }

  const saved = scrollport.scrollTop;
  let page = 0;
  try {
    scrollport.scrollTop = 0;
    await visit(page);
    while (scrollport.scrollTop + scrollport.clientHeight < scrollport.scrollHeight - 1) {
      const previous = scrollport.scrollTop;
      scrollport.scrollTop = Math.min(scrollport.scrollHeight - scrollport.clientHeight,
        previous + Math.max(200, Math.floor(scrollport.clientHeight * 0.85)));
      if (scrollport.scrollTop <= previous) throw new Error(label + " settings scroll did not advance");
      await visit(++page);
    }
  } finally {
    scrollport.scrollTop = saved;
  }
  return page + 1;
}
