/* ── DOM refs ── */
const urlInput = document.querySelector('#url-input');
const manualAsinInput = document.querySelector('#manual-asin');
const analyzeBtn = document.querySelector('#analyze-btn');
const analyzeStatus = document.querySelector('#analyze-status');
const directHibidUrlInput = document.querySelector('#direct-hibid-url');
const directHibidTitleInput = document.querySelector('#direct-hibid-title');
const directHibidPriceInput = document.querySelector('#direct-hibid-price');
const directHibidThresholdInput = document.querySelector('#direct-hibid-threshold');
const addDirectBtn = document.querySelector('#add-direct-btn');
const addDirectStatus = document.querySelector('#add-direct-status');

const stepUrls = document.querySelector('#step-urls');
const stepReview = document.querySelector('#step-review');
const urlDetailsNode = document.querySelector('#url-details');
const manualBanner = document.querySelector('#manual-banner');

const reviewTitle = document.querySelector('#review-title');
const reviewPrice = document.querySelector('#review-price');
const reviewThreshold = document.querySelector('#review-threshold');
const reviewPriceSource = document.querySelector('#review-price-source');
const reviewKeywords = document.querySelector('#review-keywords');
const reviewUrls = document.querySelector('#review-urls');
const reviewHibidUrls = document.querySelector('#review-hibid-urls');
const saveBtn = document.querySelector('#save-btn');
const backBtn = document.querySelector('#back-btn');
const saveStatus = document.querySelector('#save-status');

const watchesNode = document.querySelector('#watches');
const matchesNode = document.querySelector('#matches');
const searchDecisionsNode = document.querySelector('#search-decisions');
const notificationsNode = document.querySelector('#notifications');
const refreshButton = document.querySelector('#refresh-btn');
const runButton = document.querySelector('#scan-btn');
const runStatus = document.querySelector('#run-status');
const ntfyForm = document.querySelector('#ntfy-form');
const ntfyStatus = document.querySelector('#ntfy-status');

/* ── helpers ── */
function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeUrl(value, fallback = '#') {
  try {
    const parsed = new URL(String(value));
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return fallback;
  }
  return fallback;
}

function money(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

function when(ms) {
  return new Date(ms).toLocaleString();
}

function toPercent(decimal) {
  return `${Math.round(decimal * 100)}%`;
}

function parseThresholdPercent(input) {
  const value = Number(input);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value / 100;
}

function toKeywordArray(input) {
  return input
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry, index, arr) => entry && arr.indexOf(entry) === index);
}

function parseUrls(text) {
  return text
    .split(/[\n,]+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function statusBadge(status) {
  const colors = { ok: '#16a34a', partial: '#ca8a04', failed: '#dc2626' };
  const labels = { ok: 'resolved', partial: 'partial', failed: 'failed' };
  const color = colors[status] || '#888';
  const label = labels[status] || status;
  return `<span style="color:${color};font-weight:700">${escapeHtml(label)}</span>`;
}

function formatNotificationReason(reason) {
  if (!reason) return 'none';
  if (reason === 'deal_lost') return 'deal lost';
  if (reason === 'urgent_under_5') return 'under 5 minutes';
  if (reason.startsWith('checkpoint_')) return `${reason.replace('checkpoint_', '')}m checkpoint`;
  return reason.replaceAll('_', ' ');
}

function formatDecisionReason(reason) {
  if (reason === 'promoted_primary_target_by_lowest_minutes_then_discount') {
    return 'promoted main target by urgency, then discount';
  }
  if (reason === 'discover_candidates_found_waiting_for_manual_promotion') {
    return 'discover bargains found and waiting for manual promotion';
  }
  if (reason === 'matching_candidates_found_but_none_qualified') {
    return 'matching listings found, but none qualified';
  }
  if (reason === 'no_matching_candidates') {
    return 'no matching candidates';
  }
  return reason.replaceAll('_', ' ');
}

function formatMatchRole(role) {
  if (role === 'primary') return 'main tracked deal';
  if (role === 'secondary') return 'backup tracked deal';
  return 'discover candidate';
}

function formatNotificationPolicy(policy) {
  if (policy === 'primary_checkpoints') return '60/45/30/15 checkpoints';
  if (policy === 'secondary_final') return 'single 15m backup alert';
  return 'browse only';
}

/* ── Step 1: Analyze URLs ── */
analyzeBtn.addEventListener('click', async () => {
  const urls = parseUrls(urlInput.value);
  const asin = manualAsinInput.value.trim();

  if (urls.length === 0 && !asin) {
    analyzeStatus.textContent = 'Enter at least one product URL or an ASIN.';
    return;
  }

  analyzeStatus.textContent = 'Analyzing...';
  analyzeBtn.disabled = true;

  try {
    const payload = {
      urls,
      manualAsin: asin || null,
      manualTitle: null,
      manualReferencePrice: null,
    };

    const response = await fetch('/api/analyze-urls', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      analyzeStatus.textContent = data.error || 'Analysis failed.';
      return;
    }

    // Render per-URL details
    if (data.urlDetails && data.urlDetails.length > 0) {
      urlDetailsNode.innerHTML = data.urlDetails
        .map(
          (d) => `
          <div class="url-detail">
            ${statusBadge(d.status)}
            <span class="url-retailer">${escapeHtml(d.retailer || 'Unknown')}</span>
            ${d.asin ? `<span class="url-asin">ASIN: ${escapeHtml(d.asin)}</span>` : ''}
            ${d.title ? `&mdash; ${escapeHtml(d.title)}` : ''}
            ${d.priceCents ? ` &mdash; ${money(d.priceCents)}` : ''}
          </div>
        `,
        )
        .join('');
    } else {
      urlDetailsNode.innerHTML = '';
    }

    // Show/hide manual banner
    if (data.needsManualInput) {
      manualBanner.classList.remove('hidden');
    } else {
      manualBanner.classList.add('hidden');
    }

    // Pre-fill review fields
    reviewTitle.value = data.title || '';
    reviewPrice.value =
      data.referencePriceCents ? (data.referencePriceCents / 100).toFixed(2) : '';
    reviewThreshold.value = '';
    reviewPriceSource.value = data.priceSource || 'auto';
    reviewKeywords.value = (data.keywords || []).join(', ');
    reviewUrls.value = (data.sourceUrls || []).join('\n');

    // Focus the right field if manual input needed
    if (data.needsManualInput) {
      if (!data.title) {
        reviewTitle.focus();
      } else if (!data.referencePriceCents) {
        reviewPrice.focus();
      } else if (!data.keywords || data.keywords.length === 0) {
        reviewKeywords.focus();
      }
    }

    analyzeStatus.textContent = '';
    stepUrls.classList.add('hidden');
    stepReview.classList.remove('hidden');
  } catch {
    analyzeStatus.textContent = 'Network error during analysis.';
  } finally {
    analyzeBtn.disabled = false;
  }
});

addDirectBtn.addEventListener('click', async () => {
  const lotUrl = directHibidUrlInput.value.trim();
  const manualTitle = directHibidTitleInput.value.trim() || null;
  const manualReferencePrice = directHibidPriceInput.value
    ? Number(directHibidPriceInput.value)
    : null;
  const bargainThreshold = parseThresholdPercent(directHibidThresholdInput.value);

  if (!lotUrl) {
    addDirectStatus.textContent = 'Enter a HiBid lot URL.';
    directHibidUrlInput.focus();
    return;
  }
  if (!Number.isFinite(manualReferencePrice) || manualReferencePrice <= 0) {
    addDirectStatus.textContent = 'Enter a manual reference price so the listing can be classified.';
    directHibidPriceInput.focus();
    return;
  }

  addDirectStatus.textContent = 'Adding direct listing...';
  addDirectBtn.disabled = true;

  try {
    const response = await fetch('/api/watches/direct-lot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lotUrl,
        manualTitle,
        manualReferencePrice,
        bargainThreshold,
      }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      addDirectStatus.textContent = data.error || 'Could not add listing.';
      return;
    }

    addDirectStatus.textContent =
      'Listing added. The dashboard will place it into tracking or the watchlist queue.';
    directHibidUrlInput.value = '';
    directHibidTitleInput.value = '';
    directHibidPriceInput.value = '';
    directHibidThresholdInput.value = '';
    await refresh();
  } catch {
    addDirectStatus.textContent = 'Network error while adding listing.';
  } finally {
    addDirectBtn.disabled = false;
  }
});

/* ── Step 2: Back ── */
backBtn.addEventListener('click', () => {
  stepReview.classList.add('hidden');
  stepUrls.classList.remove('hidden');
  saveStatus.textContent = '';
});

/* ── Step 2: Save watch ── */
saveBtn.addEventListener('click', async () => {
  const title = reviewTitle.value.trim();
  const keywords = toKeywordArray(reviewKeywords.value);
  const priceDollars = Number(reviewPrice.value);
  const bargainThreshold = parseThresholdPercent(reviewThreshold.value);
  const sourceUrls = reviewUrls.value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const hibidUrls = reviewHibidUrls.value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (!title) {
    saveStatus.textContent = 'Title is required.';
    reviewTitle.focus();
    return;
  }
  if (keywords.length === 0 && hibidUrls.length === 0) {
    saveStatus.textContent = 'Add at least one keyword or one direct HiBid link.';
    reviewKeywords.focus();
    return;
  }
  if (!Number.isFinite(priceDollars) || priceDollars <= 0) {
    saveStatus.textContent = 'A valid reference price is required.';
    reviewPrice.focus();
    return;
  }

  saveStatus.textContent = 'Saving watch...';
  saveBtn.disabled = true;

  try {
    const payload = {
      title,
      keywords,
      referencePriceCents: Math.round(priceDollars * 100),
      bargainThreshold,
      priceSource: reviewPriceSource.value || 'manual',
      sourceUrls,
      hibidUrls,
    };

    const response = await fetch('/api/watches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      saveStatus.textContent = data.error || 'Could not save watch.';
      return;
    }

    saveStatus.textContent = 'Watch saved!';
    urlInput.value = '';
    manualAsinInput.value = '';
    reviewTitle.value = '';
    reviewPrice.value = '';
    reviewThreshold.value = '';
    reviewKeywords.value = '';
    reviewUrls.value = '';
    reviewHibidUrls.value = '';
    urlDetailsNode.innerHTML = '';
    manualBanner.classList.add('hidden');

    stepReview.classList.add('hidden');
    stepUrls.classList.remove('hidden');
    await refresh();
  } catch {
    saveStatus.textContent = 'Network error while saving.';
  } finally {
    saveBtn.disabled = false;
  }
});

/* ── Renders ── */
function renderWatches(watches, defaults, matches) {
  if (watches.length === 0) {
    watchesNode.innerHTML = '<p>No tracked listings or watchlist items yet.</p>';
    return;
  }

  const tracked = watches.filter((watch) => watch.mode === 'watching');
  const queued = watches.filter((watch) => watch.mode !== 'watching');
  const trackedMatchesByWatchId = new Map();

  matches
    .filter((match) => match.role === 'primary' || match.role === 'secondary')
    .forEach((match) => {
      const existing = trackedMatchesByWatchId.get(match.watchId) || [];
      existing.push(match);
      trackedMatchesByWatchId.set(match.watchId, existing);
    });

  const renderWatchCard = (watch) => `
      <div class="list-item">
        <strong>${escapeHtml(watch.title)}</strong><br />
        MSRP / Ref: ${money(watch.referencePriceCents)} (${watch.priceSource})<br />
        Threshold: ${watch.bargainThreshold ? toPercent(watch.bargainThreshold) : `default ${toPercent(defaults.bargainThreshold)}`}<br />
        State: ${watch.mode === 'watching' ? 'tracking active lot' : 'searching watchlist'}<br />
        Keywords: ${escapeHtml(watch.keywords.join(', '))}<br />
        ${
          watch.postedLotUrl
            ? `<small>Posted lot: ${escapeHtml(watch.postedLotUrl)}</small><br />`
            : ''
        }
        ${
          watch.targetLotUrl
            ? `<small>Active target: ${escapeHtml(watch.targetLotUrl)}</small><br />`
            : ''
        }
        ${
          watch.lastSearchAtMs
            ? `<small>Last search: ${escapeHtml(when(watch.lastSearchAtMs))}</small><br />`
            : ''
        }
        ${
          watch.sourceUrls && watch.sourceUrls.length > 0
            ? `<small>Sources: ${watch.sourceUrls.map((u) => escapeHtml(u)).join(', ')}</small><br />`
            : ''
        }
        ${
          watch.hibidUrls && watch.hibidUrls.length > 0
            ? `<small>Direct HiBid: ${watch.hibidUrls.map((u) => escapeHtml(u)).join(', ')}</small><br />`
            : ''
        }
        ${
          (trackedMatchesByWatchId.get(watch.id) || []).length > 0
            ? `<small>Tracked listings: ${(trackedMatchesByWatchId.get(watch.id) || [])
                .map((match) => `${formatMatchRole(match.role)} — ${match.lotTitle}`)
                .map((value) => escapeHtml(value))
                .join(' | ')}</small><br />`
            : ''
        }
        <button data-delete="${watch.id}" class="ghost">Delete</button>
      </div>
    `;

  watchesNode.innerHTML = `
    <div class="list-item">
      <strong>Tracked deals</strong><br />
      <small>${tracked.length > 0 ? `${tracked.length} active` : 'No active tracked deals'}</small>
    </div>
    ${tracked.map(renderWatchCard).join('') || '<p>No active tracked deals.</p>'}
    <div class="list-item">
      <strong>Watchlist queue</strong><br />
      <small>${queued.length > 0 ? `${queued.length} searching` : 'No searching items'}</small>
    </div>
    ${queued.map(renderWatchCard).join('') || '<p>No searching watchlist items.</p>'}
  `;

  watchesNode.querySelectorAll('button[data-delete]').forEach((button) => {
    button.addEventListener('click', async () => {
      await fetch(`/api/watches/${button.getAttribute('data-delete')}`, {
        method: 'DELETE',
      });
      await refresh();
    });
  });
}

function renderMatches(matches) {
  const discoverMatches = matches.filter((match) => match.role === 'discover');

  if (discoverMatches.length === 0) {
    matchesNode.innerHTML = '<p>No discovered opportunities yet.</p>';
    return;
  }

  matchesNode.innerHTML = discoverMatches
    .map(
      (match) => {
        return `
      <div class="list-item">
        <a href="${escapeHtml(safeUrl(match.lotUrl, '#'))}" target="_blank" rel="noopener noreferrer">
          <strong>${escapeHtml(match.lotTitle)}</strong>
        </a><br />
        Intent: ${escapeHtml(match.watchTitle)}<br />
        Role: ${escapeHtml(formatMatchRole(match.role))}<br />
        State: ${match.qualifies ? 'qualifies now' : 'browse-only'}${match.linkedWatchlist ? ' | linked to watchlist' : ' | overridden'}<br />
        Policy: ${escapeHtml(formatNotificationPolicy(match.notificationPolicy))}<br />
        ${match.selectionReason ? `Reason: ${escapeHtml(formatDecisionReason(match.selectionReason))}<br />` : ''}
        Bid: ${money(match.bidCents)} | Ratio: ${(match.ratio * 100).toFixed(1)}%<br />
        Remaining: ${match.minutesRemaining ?? 'n/a'} min<br />
        Alerts: ${match.notificationCount} | Last alert: ${escapeHtml(formatNotificationReason(match.lastNotificationReason))}<br />
        ${
          match.notificationReasons.length > 0
            ? `History: ${escapeHtml(match.notificationReasons.map(formatNotificationReason).join(', '))}<br />`
            : ''
        }
        ${
          match.qualifies
            ? `<div class="row">
                <button data-promote-linked="${match.matchId}" type="button">Track linked</button>
                <button data-promote-overridden="${match.matchId}" type="button" class="ghost">Track overridden</button>
              </div>`
            : '<small>Browse-only until it qualifies or you explicitly choose a different tracked path.</small><br />'
        }
        Updated: ${when(match.updatedAtMs)}
      </div>
    `;
      },
    )
    .join('');

  const promote = async (matchId, linkedWatchlist) => {
    runStatus.textContent = linkedWatchlist
      ? 'Promoting discover bargain into linked tracking...'
      : 'Promoting discover bargain into overridden tracking...';

    const response = await fetch(`/api/matches/${matchId}/promote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ linkedWatchlist }),
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      runStatus.textContent = data.error || 'Could not promote discover opportunity.';
      return;
    }

    runStatus.textContent = linkedWatchlist
      ? 'Discover bargain promoted into linked tracking.'
      : 'Discover bargain promoted into overridden tracking.';
    await refresh();
  };

  matchesNode.querySelectorAll('button[data-promote-linked]').forEach((button) => {
    button.addEventListener('click', async () => {
      await promote(button.getAttribute('data-promote-linked'), true);
    });
  });

  matchesNode.querySelectorAll('button[data-promote-overridden]').forEach((button) => {
    button.addEventListener('click', async () => {
      await promote(button.getAttribute('data-promote-overridden'), false);
    });
  });
}

function renderSearchDecisions(searchDecisions) {
  if (searchDecisions.length === 0) {
    searchDecisionsNode.innerHTML = '<p>No search decisions yet.</p>';
    return;
  }

  searchDecisionsNode.innerHTML = searchDecisions
    .map(
      (decision) => `
      <div class="list-item">
        <strong>${escapeHtml(decision.watchTitle)}</strong><br />
        Candidates: ${decision.candidateCount}<br />
        Decision: ${escapeHtml(formatDecisionReason(decision.decisionReason))}<br />
        ${
          decision.promotedLotUrl
            ? `<small>Promoted: <a href="${escapeHtml(safeUrl(decision.promotedLotUrl, '#'))}" target="_blank" rel="noopener noreferrer">${escapeHtml(decision.promotedLotTitle || decision.promotedLotUrl)}</a></small><br />`
            : ''
        }
        <small>Searched: ${escapeHtml(when(decision.searchedAtMs))}</small>
      </div>
    `,
    )
    .join('');
}

function renderNotifications(notifications) {
  if (notifications.length === 0) {
    notificationsNode.innerHTML = '<p>No notifications yet.</p>';
    return;
  }

  notificationsNode.innerHTML = notifications
    .map(
      (notification) => `
      <div class="list-item">
        <strong>${escapeHtml(notification.watchTitle)}</strong><br />
        Alert: ${escapeHtml(formatNotificationReason(notification.reason))}<br />
        Lot: <a href="${escapeHtml(safeUrl(notification.lotUrl, '#'))}" target="_blank" rel="noopener noreferrer">${escapeHtml(notification.lotTitle)}</a><br />
        Bid: ${money(notification.bidCents)}<br />
        <small>Sent: ${escapeHtml(when(notification.createdAtMs))}</small>
      </div>
    `,
    )
    .join('');
}

async function refresh() {
  const response = await fetch('/api/dashboard');
  const data = await response.json();
  renderWatches(data.watches, data.defaults, data.recentMatches);
  renderMatches(data.recentMatches);
  renderSearchDecisions(data.recentSearchDecisions);
  renderNotifications(data.recentNotifications);

  document.querySelector('#ntfy-server').value = data.ntfy.server;
  document.querySelector('#ntfy-topic').value = data.ntfy.topic;
  document.querySelector('#ntfy-token').value = data.ntfy.token;

  if (data.latestRun) {
    runStatus.textContent = `Last run ${when(data.latestRun.finishedAtMs)} | lots: ${data.latestRun.totalLots} | matches: ${data.latestRun.totalCandidates} | notified: ${data.latestRun.totalNotified}`;
  } else {
    runStatus.textContent = 'No scan has completed yet.';
  }
}

/* ── Global actions ── */
runButton.addEventListener('click', async () => {
  runStatus.textContent = 'Running scan...';
  const response = await fetch('/api/run-now', { method: 'POST' });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    runStatus.textContent = data.error || 'Scan failed.';
    return;
  }

  runStatus.textContent = `Scan complete. Notified: ${data.totalNotified}`;
  await refresh();
});

refreshButton.addEventListener('click', () => {
  void refresh();
});

ntfyForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  ntfyStatus.textContent = 'Saving ntfy settings...';

  const payload = {
    server: document.querySelector('#ntfy-server').value,
    topic: document.querySelector('#ntfy-topic').value,
    token: document.querySelector('#ntfy-token').value,
  };

  const response = await fetch('/api/settings/ntfy', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    ntfyStatus.textContent = data.error || 'Could not save settings';
    return;
  }

  ntfyStatus.textContent = 'Settings saved.';
});

void refresh();
