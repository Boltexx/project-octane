// Implements the bounded, reviewed subset of uBlock Origin's replace-node-text scriptlet.
function zephiumReplaceNodeText(nodeName, findText, replacement = '', ...rawOptions) {
    if (typeof nodeName !== 'string' || typeof findText !== 'string' || findText === '') {
        return;
    }
    const textNode = nodeName.toLowerCase() === '#text';
    if (!textNode && !/^[a-z][a-z0-9-]*$/i.test(nodeName)) {
        return;
    }

    let replace;
    const regexText = /^\/((?:\\.|[^/])*)\/([dgimsuvy]*)$/.exec(findText);
    if (regexText !== null) {
        try {
            const pattern = new RegExp(regexText[1], regexText[2]);
            replace = (value) => value.replace(pattern, replacement);
        } catch (e) {
            return;
        }
    } else {
        replace = (value) => value.replace(findText, replacement);
    }

    const options = {};
    for (let i = 0; i + 1 < rawOptions.length; i += 2) {
        options[rawOptions[i]] = rawOptions[i + 1];
    }
    const conditions = [];
    const exclusions = [];
    for (const key of ['condition', 'includes']) {
        if (typeof options[key] === 'string' && options[key] !== '') {
            conditions.push(zephiumPattern(options[key]));
        }
    }
    if (typeof options.excludes === 'string' && options.excludes !== '') {
        exclusions.push(zephiumPattern(options.excludes));
    }

    const parsedCount = Number(options.sedCount);
    const substitutionLimit = Number.isSafeInteger(parsedCount) && parsedCount > 0
        ? Math.min(parsedCount, 100)
        : 0;
    const parsedTimeout = Number(options.quitAfter);
    const timeout = Number.isFinite(parsedTimeout) && parsedTimeout > 0
        ? Math.min(parsedTimeout, 30_000)
        : 0;
    const stay = options.stay === '1';
    const targetName = nodeName.toUpperCase();
    const maxVisitedNodes = 4096;
    const maxTextLength = 1024 * 1024;
    let visitedNodes = 0;
    let substitutions = 0;
    let stopped = false;
    let timer;
    let readyListener;
    const observer = new MutationObserver((records) => {
        for (const record of records) {
            if (record.type === 'characterData') {
                visit(record.target);
            } else {
                for (const node of record.addedNodes) {
                    visit(node);
                    if (stopped) break;
                }
            }
            if (stopped) break;
        }
    });
    const stop = () => {
        if (stopped) return;
        stopped = true;
        observer.disconnect();
        if (timer !== undefined) clearTimeout(timer);
        if (readyListener !== undefined) {
            document.removeEventListener('DOMContentLoaded', readyListener);
        }
    };
    const apply = (node) => {
        if (stopped || visitedNodes >= maxVisitedNodes) {
            stop();
            return;
        }
        visitedNodes++;
        const value = textNode ? node.data : node.textContent;
        if (typeof value !== 'string' || value.length === 0 || value.length > maxTextLength) {
            return;
        }
        if (!conditions.every((condition) => condition(value))
            || exclusions.some((exclude) => exclude(value))) {
            return;
        }
        let changed;
        try {
            changed = replace(value);
        } catch (e) {
            return;
        }
        if (changed === value) return;
        if (textNode) node.data = changed;
        else node.textContent = changed;
        substitutions++;
        if (substitutionLimit > 0 && substitutions >= substitutionLimit) stop();
    };
    function visit(root) {
        if (stopped || root === null) return;
        if (textNode) {
            if (root.nodeType === Node.TEXT_NODE) apply(root);
            if (!stopped && root.nodeType !== Node.TEXT_NODE
                && typeof document.createTreeWalker === 'function') {
                const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
                let node;
                while (!stopped && (node = walker.nextNode()) !== null) apply(node);
            }
            return;
        }
        if (root.nodeType === Node.ELEMENT_NODE && root.nodeName === targetName) {
            apply(root);
        }
        if (stopped || typeof root.getElementsByTagName !== 'function') return;
        const descendants = root.getElementsByTagName(targetName);
        for (let i = 0; !stopped && i < descendants.length; i++) apply(descendants[i]);
    }

    if (document.readyState === 'loading') {
        observer.observe(document, { childList: true, characterData: true, subtree: true });
        if (!stay && timeout === 0) {
            readyListener = stop;
            document.addEventListener('DOMContentLoaded', readyListener, { once: true });
        } else if (timeout > 0) {
            readyListener = () => { timer = setTimeout(stop, timeout); };
            document.addEventListener('DOMContentLoaded', readyListener, { once: true });
        }
        visit(document);
    } else {
        visit(document);
        stop();
    }
}
