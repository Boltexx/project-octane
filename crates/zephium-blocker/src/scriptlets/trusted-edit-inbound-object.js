// Supports the bounded legacy JSONPath subset used by uBlock's active YouTube quick fixes.
function zephiumTrustedEditInboundObject(methodName, argumentIndex, expression) {
    if (methodName !== 'JSON.stringify' || Number(argumentIndex) !== 0
        || typeof expression !== 'string' || expression.length > 4096) {
        return;
    }

    const plan = zephiumParseTrustedEdit(expression);
    if (plan === null) return;

    const key = Symbol.for('edenium.trusted-edit-inbound-object.v1');
    let state = window[key];
    if (state === undefined) {
        const original = JSON.stringify;
        if (typeof original !== 'function') return;
        state = { version: 1, plans: [], before: [], active: false };
        const wrapper = new Proxy(original, {
            apply(target, thisArg, args) {
                if (!state.active && Array.isArray(args) && args[0] !== null
                    && typeof args[0] === 'object') {
                    state.active = true;
                    try {
                        const beforeCount = Math.min(state.before.length, 8);
                        for (let i = 0; i < beforeCount; i++) {
                            try { state.before[i](args[0]); } catch (e) { }
                        }
                        const count = Math.min(state.plans.length, 16);
                        for (let i = 0; i < count; i++) {
                            try {
                                zephiumApplyTrustedEdit(args[0], state.plans[i]);
                            } catch (e) { }
                        }
                    } finally {
                        state.active = false;
                    }
                }
                return Reflect.apply(target, thisArg, args);
            },
        });
        try {
            Object.defineProperty(window, key, {
                configurable: false,
                enumerable: false,
                value: state,
            });
            JSON.stringify = wrapper;
        } catch (e) {
            return;
        }
    }
    if (state.version !== 1 || !Array.isArray(state.plans) || state.plans.length >= 16) {
        return;
    }
    if (!Array.isArray(state.before)) state.before = [];
    state.plans.push(plan);
}

function zephiumParseTrustedEdit(expression) {
    let bracketDepth = 0;
    let parenDepth = 0;
    let quote = '';
    let escaped = false;
    let assignment = -1;
    let append = false;
    for (let i = 0; i < expression.length; i++) {
        const c = expression[i];
        if (escaped) { escaped = false; continue; }
        if (c === '\\') { escaped = true; continue; }
        if (quote !== '') {
            if (c === quote) quote = '';
            continue;
        }
        if (c === '"' || c === "'") { quote = c; continue; }
        if (c === '[') { bracketDepth++; continue; }
        if (c === ']') { bracketDepth--; if (bracketDepth < 0) return null; continue; }
        if (c === '(') { parenDepth++; continue; }
        if (c === ')') { parenDepth--; if (parenDepth < 0) return null; continue; }
        if (bracketDepth === 0 && parenDepth === 0 && c === '=') {
            if (i > 0 && expression[i - 1] === '+') {
                assignment = i - 1;
                append = true;
            } else {
                assignment = i;
            }
            break;
        }
    }
    if (assignment <= 0) return null;
    const operatorLength = append ? 2 : 1;
    const path = expression.slice(0, assignment).trim();
    const valueText = expression.slice(assignment + operatorLength).trim();
    const steps = zephiumParseTrustedPath(path);
    if (steps === null || steps.length === 0) return null;

    if (append) {
        let value;
        try { value = JSON.parse(valueText); } catch (e) { return null; }
        if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
        return { steps, operation: 'merge', value };
    }

    if (valueText.startsWith('repl(') && valueText.endsWith(')')) {
        if (steps[steps.length - 1].kind !== 'property') return null;
        const target = steps.pop();
        let options;
        try { options = JSON.parse(valueText.slice(5, -1)); } catch (e) { return null; }
        if (options === null || typeof options !== 'object'
            || (typeof options.regex !== 'string' && typeof options.pattern !== 'string')
            || typeof options.replacement !== 'string') return null;
        let regexSource = options.regex ?? options.pattern;
        let flags = '';
        const literal = /^\/((?:\\.|[^/])*)\/([dgimsuvy]*)$/.exec(regexSource);
        if (literal !== null) {
            regexSource = literal[1].replace(/\x08/g, '\\b');
            flags = literal[2].replace(/[gy]/g, '');
        }
        if (regexSource.length > 256) return null;
        try {
            return {
                steps,
                operation: 'replace',
                property: target.name,
                regex: new RegExp(regexSource, flags),
                replacement: options.replacement,
            };
        } catch (e) {
            return null;
        }
    }

    if (steps[steps.length - 1].kind !== 'property') return null;
    const target = steps.pop();
    let value;
    try { value = JSON.parse(valueText); } catch (e) { return null; }
    return { steps, operation: 'set', property: target.name, value };
}

function zephiumParseTrustedPath(path) {
    if (path.length === 0 || path.length > 2048) return null;
    const steps = [];
    let i = 0;
    while (i < path.length) {
        if (path[i] === '.') {
            i++;
            const start = i;
            while (i < path.length && /[A-Za-z0-9_$-]/.test(path[i])) i++;
            if (start === i) return null;
            const name = path.slice(start, i);
            if (!zephiumSafeTrustedProperty(name)) return null;
            steps.push({ kind: 'property', name });
        } else if (path[i] === '[') {
            const close = path.indexOf(']', i + 1);
            if (close < 0) return null;
            const selector = path.slice(i + 1, close).trim();
            const step = zephiumParseTrustedSelector(selector);
            if (step === null) return null;
            steps.push(step);
            i = close + 1;
        } else {
            return null;
        }
        if (steps.length > 32) return null;
    }
    return steps;
}

function zephiumParseTrustedSelector(selector) {
    if (selector.startsWith('?.')) {
        const body = selector.slice(2);
        let operatorIndex = -1;
        let operator = '';
        let regexLiteral = false;
        let quote = '';
        let escaped = false;
        for (let i = 0; i < body.length; i++) {
            const c = body[i];
            if (escaped) { escaped = false; continue; }
            if (c === '\\') { escaped = true; continue; }
            if (quote !== '') {
                if (c === quote) quote = '';
                continue;
            }
            if (c === '"' || c === "'") { quote = c; continue; }
            if (c === '/' && body.slice(0, i).includes('=')) regexLiteral = !regexLiteral;
            if (regexLiteral) continue;
            if (body.startsWith('*=', i) || body.startsWith('==', i)) {
                operatorIndex = i;
                operator = body.slice(i, i + 2);
                break;
            }
            if (c === '=' && body[i + 1] !== '=') {
                operatorIndex = i;
                operator = '=';
                break;
            }
        }
        if (operatorIndex < 0) {
            const name = body.trim();
            if (!zephiumSafeTrustedProperty(name)) return null;
            return { kind: 'property', name };
        }
        const propertyPath = body.slice(0, operatorIndex).trim();
        const names = zephiumParseTrustedPropertyPath(propertyPath);
        if (names === null) return null;
        const operand = body.slice(operatorIndex + operator.length).trim();
        if (operator === '=') {
            const literal = /^\/((?:\\.|[^/])*)\/([dgimsuvy]*)$/.exec(operand);
            if (literal === null || literal[1].length > 256) return null;
            try {
                return { kind: 'filter', names, operator: 'regex', value: new RegExp(literal[1], literal[2].replace(/[gy]/g, '')) };
            } catch (e) {
                return null;
            }
        }
        let value;
        try { value = JSON.parse(operand); } catch (e) { return null; }
        if (typeof value !== 'string' || value.length > 256) return null;
        return {
            kind: 'filter',
            names,
            operator: operator === '*=' ? 'contains' : 'equals',
            value,
        };
    }
    return null;
}

function zephiumParseTrustedPropertyPath(path) {
    const names = path.split('.');
    if (names.length === 0 || names.length > 16
        || names.some((name) => !zephiumSafeTrustedProperty(name))) return null;
    return names;
}

function zephiumSafeTrustedProperty(name) {
    return typeof name === 'string'
        && /^[A-Za-z_$][A-Za-z0-9_$-]{0,63}$/.test(name)
        && name !== '__proto__' && name !== 'prototype' && name !== 'constructor';
}

function zephiumApplyTrustedEdit(root, plan) {
    let nodes = [root];
    for (const step of plan.steps) {
        const next = [];
        if (step.kind === 'property') {
            for (const node of nodes) {
                if (node === null || typeof node !== 'object'
                    || !Object.prototype.hasOwnProperty.call(node, step.name)) continue;
                const value = node[step.name];
                if (value !== null && typeof value === 'object') next.push(value);
                if (next.length >= 256) break;
            }
        } else if (step.kind === 'filter') {
            for (const node of nodes) {
                const result = zephiumReadTrustedPath(node, step.names);
                if (!result.found) continue;
                if (step.operator === 'contains'
                    && typeof result.value === 'string' && result.value.includes(step.value)) next.push(node);
                else if (step.operator === 'equals' && result.value === step.value) next.push(node);
                else if (step.operator === 'regex' && typeof result.value === 'string'
                    && step.value.test(result.value)) next.push(node);
            }
        }
        nodes = next;
        if (nodes.length === 0) return;
    }

    if (plan.operation === 'merge') {
        for (const node of nodes) {
            if (node === null || typeof node !== 'object' || Array.isArray(node)) continue;
            for (const key of Object.keys(plan.value)) {
                if (!zephiumSafeTrustedProperty(key)) continue;
                Object.defineProperty(node, key, {
                    configurable: true,
                    enumerable: true,
                    writable: true,
                    value: plan.value[key],
                });
            }
        }
        return;
    }

    for (const node of nodes) {
        if (node === null || typeof node !== 'object' || Array.isArray(node)
            || !Object.prototype.hasOwnProperty.call(node, plan.property)) continue;
        if (plan.operation === 'set') {
            Object.defineProperty(node, plan.property, {
                configurable: true,
                enumerable: true,
                writable: true,
                value: plan.value,
            });
        } else if (plan.operation === 'replace' && typeof node[plan.property] === 'string') {
            const replaced = node[plan.property].replace(plan.regex, plan.replacement);
            Object.defineProperty(node, plan.property, {
                configurable: true,
                enumerable: true,
                writable: true,
                value: replaced,
            });
        }
    }
}

function zephiumReadTrustedPath(root, names) {
    let value = root;
    for (const name of names) {
        if (value === null || typeof value !== 'object'
            || !Object.prototype.hasOwnProperty.call(value, name)) {
            return { found: false, value: undefined };
        }
        value = value[name];
    }
    return { found: true, value };
}
