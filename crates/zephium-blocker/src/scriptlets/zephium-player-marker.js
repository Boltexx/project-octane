// Adds the active YouTube quick-fix marker to player request payloads before
// the trusted quick-fix edits inspect those same objects.
function zephiumPlayerMarker(...rawMarkers) {
    const markers = [...new Set(rawMarkers.filter((value) =>
        typeof value === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(value)))];
    if (markers.length === 0) return;

    const state = window[Symbol.for('edenium.trusted-edit-inbound-object.v1')];
    if (state === null || typeof state !== 'object' || state.version !== 1
        || !Array.isArray(state.before) || state.before.length >= 8) return;

    const markerPattern = new RegExp(`;\\s*(?:${markers.join('|')})(?:\\b|$)`);
    const isPremium = () => {
        if (location.href.startsWith('https://www.youtube.com/tv#/')) return true;
        const logo = window.ytInitialData?.topbar?.desktopTopbarRenderer
            ?.logo?.topbarLogoRenderer?.iconImage?.iconType;
        if (logo === 'YOUTUBE_PREMIUM_LOGO') return true;
        const mastheadLogo = document.getElementById('masthead')?.getAttribute('logo-type');
        return mastheadLogo === 'YOUTUBE_PREMIUM_LOGO';
    };

    const addMarker = (client) => {
        if (client === null || typeof client !== 'object'
            || typeof client.userAgent !== 'string' || isPremium()) return;
        const userAgent = client.userAgent;
        if (userAgent.toLowerCase().includes('premium') || markerPattern.test(userAgent)) return;
        const marker = markers[0];
        const platform = /Mozilla\/5\.0 \([^)]+\)/.exec(userAgent)?.[0];
        const marked = platform === undefined
            ? `${userAgent}; ${marker}`
            : userAgent.replace(platform, `${platform}; ${marker}`);
        try { client.userAgent = marked; } catch (e) { }
    };

    state.before.push((root) => {
        if (root === null || typeof root !== 'object' || Array.isArray(root)) return;
        const clients = [
            root.attestationRequest?.context?.client,
            root.serializedThirdPartyEmbedConfig?.context?.client,
            root.context?.thirdParty?.embeddedPlayerContext?.context?.client,
        ];
        const visited = new Set();
        for (const client of clients) {
            if (client === null || typeof client !== 'object' || visited.has(client)) continue;
            visited.add(client);
            addMarker(client);
        }
    });
}
