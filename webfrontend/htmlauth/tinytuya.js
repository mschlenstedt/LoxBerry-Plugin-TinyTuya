// TinyTuya plugin: devices and settings
(function () {
	'use strict';

	const $ = id => document.getElementById(id);
	const phrases = {};
	document.querySelectorAll('#tt-phrases span').forEach(s => { phrases[s.dataset.key] = s.textContent; });
	const T = (key, ...values) => (phrases['JS.' + key] || key).replace(/\{(\d)\}/g, (m, i) => values[i]);
	const number = n => n.toLocaleString(T('LOCALE'), { maximumFractionDigits: 3 });
	const wait = ms => new Promise(done => setTimeout(done, ms));

	function el(tag, attributes, ...children) {
		const e = document.createElement(tag);
		for (const [name, value] of Object.entries(attributes || {})) {
			if (name in e && name !== 'list') e[name] = value; else e.setAttribute(name, value);
		}
		e.append(...children);
		return e;
	}

	function say(e, text, kind) {
		e.textContent = text;
		e.dataset.kind = kind || '';
	}

	async function ask(ajax, data) {
		const answer = await fetch('index.cgi', { method: 'POST', body: new URLSearchParams({ ajax, ...data }) });
		return answer.json();
	}

	document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });


	/* ---- SecurePIN ---- */

	// Asks for the PIN and checks it. Resolves to null if the user cancels.
	function askPin(message) {
		const dialog = $('pindialog'), input = $('securepin');
		input.value = '';
		say($('pinmessage'), message || '', 'error');
		dialog.showModal();
		return new Promise(done => {
			let pin = null;
			dialog.onclose = () => done(pin);
			$('pinform').onsubmit = async event => {
				event.preventDefault();
				$('pinok').disabled = true;
				say($('pinmessage'), T('PIN_CHECK'));
				const secpin = input.value;
				const error = await ask('checksecpin', { secpin }).then(a => a.error || 0, () => -1);
				$('pinok').disabled = false;
				if (error) {
					say($('pinmessage'), pinError(error), 'error');
					input.select();
					return;
				}
				sessionStorage.setItem('securePIN', secpin);
				pin = secpin;
				dialog.close();
			};
		});
	}

	function pinError(error) {
		return T({ 1: 'PIN_WRONG', 2: 'PIN_OPEN', 3: 'PIN_LOCKED' }[error] || 'PIN_ERROR');
	}

	// Request that needs the PIN. Resolves to null if the user cancels.
	async function askWithPin(ajax, data) {
		let secpin = sessionStorage.getItem('securePIN') || await askPin();
		while (secpin !== null) {
			const answer = await ask(ajax, { ...data, secpin });
			if (!answer.secpinerror) return answer;
			sessionStorage.removeItem('securePIN');
			secpin = await askPin(pinError(answer.error));
		}
		return null;
	}


	/* ---- What the devices are and what they can do ---- */

	const PICTURES = {
		light: '<path class="l" d="M32 7a18 18 0 0 0-11 32.2c2.7 2.1 4 4.5 4 7.3h14c0-2.8 1.3-5.2 4-7.3A18 18 0 0 0 32 7z"/><rect class="b" x="25" y="49" width="14" height="4" rx="2"/><rect class="b" x="27" y="55" width="10" height="4" rx="2"/>',
		plug: '<rect class="b" x="7" y="7" width="50" height="50" rx="13"/><circle class="l" cx="32" cy="32" r="19"/><circle class="g" cx="32" cy="32" r="15"/><circle class="b" cx="25.5" cy="32" r="2.8"/><circle class="b" cx="38.5" cy="32" r="2.8"/>',
		switch: '<rect class="b" x="11" y="6" width="42" height="52" rx="10"/><rect class="l" x="20" y="15" width="24" height="34" rx="6"/>',
		climate: '<path class="b" d="M32 5a9 9 0 0 0-9 9v21a14 14 0 1 0 18 0V14a9 9 0 0 0-9-9z"/><path class="g" d="M32 11a3 3 0 0 0-3 3v24.6a8 8 0 1 0 6 0V14a3 3 0 0 0-3-3z"/><circle class="b" cx="32" cy="46" r="5"/><rect class="b" x="30.5" y="25" width="3" height="19"/>',
		heating: '<circle class="b" cx="32" cy="32" r="26"/><circle class="l" cx="32" cy="32" r="20"/><circle class="b" cx="32" cy="32" r="15"/><rect class="l" x="30" y="12" width="4" height="12" rx="2"/>',
		contact: '<rect class="b" x="13" y="8" width="17" height="48" rx="6"/><rect class="l move" x="33" y="17" width="10" height="30" rx="5"/>',
		motion: '<path class="l" d="M13 39a19 19 0 0 1 38 0z"/><rect class="b" x="9" y="41" width="46" height="10" rx="5"/>',
		alarm: '<path class="b" d="M32 5c11 13 18 21 18 32a18 18 0 0 1-36 0C14 26 21 18 32 5z"/><circle class="l" cx="32" cy="38" r="8"/>',
		cover: '<rect class="b" x="8" y="7" width="48" height="8" rx="4"/><g class="l"><rect x="12" y="18" width="40" height="6" rx="2"/><rect x="12" y="26" width="40" height="6" rx="2"/><rect x="12" y="34" width="40" height="6" rx="2"/><rect x="12" y="42" width="40" height="6" rx="2"/></g><rect class="b" x="12" y="50" width="40" height="5" rx="2.5"/>',
		other: '<rect class="b" x="7" y="17" width="50" height="30" rx="9"/><circle class="l" cx="46" cy="32" r="4"/><rect class="g" x="15" y="30" width="20" height="4" rx="2"/>'
	};
	const POWER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v9M7 6.3a8 8 0 1 0 10 0"/></svg>';
	// Categories of the Tuya cloud
	const KINDS = {
		light: 'dj dd xdd fwd dc tgq tyndj gyd fsd tgkg', plug: 'cz pc', switch: 'kg tdq wxkg', climate: 'wsdcg ldcg co2bj hjjcy',
		heating: 'wk wkf qn kt', contact: 'mcs', motion: 'pir hps', alarm: 'sj ywbj rqbj cobj', cover: 'cl clkg ckmkzq'
	};
	const SWITCH = /^(switch(_\d+|_led)?|switch_usb\d+|power|start)$/;
	// Measured values, everything else may be set
	const READONLY = /^(cur_|va_|add_ele|battery|fault|temp_current|humidity|electric_|voltage_coe|power_coe|.*_state$|pir$|percent_state|work_state|total_|phase_|forward_energy|temper_alarm)/;

	function kindOf(device) {
		for (const kind in KINDS) if (KINDS[kind].split(' ').includes(device.category)) return kind;
		const codes = Object.values(device.mapping).map(m => m && m.code);
		if (codes.includes('switch_led')) return 'light';
		if (codes.includes('cur_power')) return 'plug';
		return codes.some(c => SWITCH.test(c)) ? 'switch' : 'other';
	}

	function picture(device, lit) {
		const e = el('span');
		e.innerHTML = `<svg class="tt-pic${lit ? ' tt-lit' : ''}" viewBox="0 0 64 64" aria-hidden="true">${PICTURES[kindOf(device)]}</svg>`;
		return e.firstChild;
	}

	// The data points of a device with their current values
	function points(device) {
		const dps = (values[device.id] || {}).dps || {};
		const ids = new Set([...Object.keys(device.mapping), ...Object.keys(dps)]);
		return [...ids].sort((a, b) => a - b).map(dp => {
			const map = device.mapping[dp] || {};
			const range = map.values && typeof map.values === 'object' ? map.values : {};
			const value = dps[dp];
			const type = map.type || { boolean: 'Boolean', number: 'Integer' }[typeof value] || 'String';
			const code = typeof map.code === 'string' ? map.code : dp;
			const main = map.code ? SWITCH.test(code) : typeof value === 'boolean' && (dp === '1' || dp === '20');
			return { dp, code, type, range, value, main: main && type === 'Boolean', settable: map.code ? !READONLY.test(code) : true };
		});
	}

	function label(point) {
		if (point.code === point.dp) return T('DP', point.dp);
		const numbered = point.code.match(/^(switch|countdown)_(\d+)$/);
		if (numbered && phrases['DP.' + numbered[1]]) return phrases['DP.' + numbered[1]] + ' ' + numbered[2];
		return phrases['DP.' + point.code.replace(/_v2$/, '')] || point.code;
	}

	const scaled = (point, value) => value / Math.pow(10, point.range.scale || 0);

	function show(point, value = point.value) {
		if (value === undefined || value === null) return '–';
		if (typeof value === 'boolean') return T(value ? 'ON' : 'OFF');
		if (typeof value === 'number') return number(scaled(point, value)) + (point.range.unit ? '\u00a0' + point.range.unit : '');
		return typeof value === 'object' ? JSON.stringify(value) : String(value);
	}

	// One line for the tile and whether the drawing is lit
	function summary(device) {
		if (!device.online) return { text: T(state.server ? 'AWAY' : 'NO_SERVER') };
		const status = values[device.id];
		if (!status) return { text: T('ASKING') };
		if (!status.dps) return { text: T(status.error === '914' ? 'WRONG_KEY' : 'NO_ANSWER') };
		const all = points(device).filter(p => p.value !== undefined);
		const find = (...codes) => all.find(p => codes.includes(p.code));
		const switches = all.filter(p => p.main);
		const on = switches.filter(p => p.value === true).length;
		const texts = [];
		let lit = on > 0;
		let p;
		if (switches.length === 1) texts.push(T(on ? 'ON' : 'OFF'));
		if (switches.length > 1) texts.push(on === switches.length ? T('ALL_ON') : on ? T('SOME_ON', on, switches.length) : T('OFF'));
		if ((p = find('doorcontact_state'))) { lit = p.value === true; texts.push(T(lit ? 'OPEN' : 'CLOSED')); }
		if ((p = find('pir'))) { lit = p.value === 'pir'; texts.push(T(lit ? 'MOTION' : 'NO_MOTION')); }
		if ((p = find('watersensor_state', 'smoke_sensor_state', 'gas_sensor_state', 'co_state'))) { lit = /^(alarm|1)$/.test(p.value); texts.push(T(lit ? 'ALARM' : 'NO_ALARM')); }
		if (on && (p = find('bright_value_v2', 'bright_value')) && p.range.max) texts.push(number(Math.round(p.value / p.range.max * 100)) + ' %');
		if ((p = find('cur_power')) && (on || !switches.length)) texts.push(show(p));
		if ((p = find('temp_current', 'va_temperature'))) texts.push(show(p));
		if ((p = find('va_humidity', 'humidity_value', 'humidity_current'))) texts.push(show(p));
		if ((p = find('temp_set'))) texts.push(T('TARGET', show(p)));
		if ((p = find('percent_state', 'percent_control'))) texts.push(show(p));
		if (!texts.length && all.length) texts.push(label(all[0]) + ': ' + show(all[0]));
		return { text: texts.slice(0, 3).join(', ') || T('NO_VALUES'), lit, single: switches.length === 1 ? switches[0] : null };
	}

	// Value like the TinyTuya server expects it: true, 25 or "25" for a text
	function forServer(point, value) {
		if (/^(enum|string|json)$/i.test(point.type) && /^(\d+|true|false)$/i.test(value)) return '"' + value + '"';
		return String(value);
	}


	/* ---- Page: devices ---- */

	let state = { devices: [] };
	const values = {};
	let shown = null;

	const byId = id => state.devices.find(d => d.id === id);
	const nameOf = device => device.name || device.product || device.id;

	function drawState() {
		const known = state.devices.filter(d => d.online).length;
		const running = state.bridge;
		// Without credentials there is nothing the bridge could do
		const fresh = !running && !$('setup').hidden;
		$('bridge').hidden = fresh;
		if (fresh) say($('state'), T('NOT_SETUP'));
		else if (!running) say($('state'), T(state.stopped ? 'BRIDGE_STOPPED' : 'BRIDGE_OFF'), 'error');
		else if (!state.server) say($('state'), T('BRIDGE_WAIT'));
		else say($('state'), T('BRIDGE_ON', known, state.devices.length));
		$('restart').textContent = T(running ? 'RESTART' : 'START_BRIDGE');
		$('restart').classList.toggle('tt-main', !running);
		$('stop').hidden = !running;
	}

	function drawTiles() {
		const list = state.devices.filter(d => d.key || !d.online)
			.sort((a, b) => b.online - a.online || nameOf(a).localeCompare(nameOf(b), T('LOCALE'), { numeric: true }));
		const tiles = $('tiles');
		const old = {};
		[...tiles.children].forEach(t => { old[t.dataset.id] = t; });
		list.forEach((device, i) => {
			const s = summary(device);
			// Tiles stay in place, so that the keyboard focus is not lost
			let tile = old[device.id];
			delete old[device.id];
			if (!tile) {
				tile = el('div', { className: 'tt-tile' }, picture(device), el('button', { type: 'button', className: 'tt-name' }), el('p'));
				tile.dataset.id = device.id;
				tile.querySelector('.tt-name').onclick = () => openDevice(device.id);
			}
			tile.classList.toggle('tt-away', !device.online);
			tile.querySelector('.tt-pic').replaceWith(picture(device, s.lit));
			tile.querySelector('.tt-name').textContent = nameOf(device);
			tile.querySelector('p').textContent = s.text;
			let power = tile.querySelector('.tt-power');
			if (!s.single) {
				if (power) power.remove();
			} else {
				if (!power) {
					power = el('button', { type: 'button', className: 'tt-power', role: 'switch' });
					power.innerHTML = POWER;
					tile.append(power);
				}
				power.setAttribute('aria-checked', s.single.value === true);
				power.setAttribute('aria-label', T('SWITCH', nameOf(device)));
				power.onclick = () => set(device.id, s.single, s.single.value !== true, power);
			}
			if (tiles.children[i] !== tile) tiles.insertBefore(tile, tiles.children[i] || null);
		});
		Object.values(old).forEach(t => t.remove());
	}

	function drawUnknown() {
		const list = state.devices.filter(d => d.online && !d.key);
		$('unknown').hidden = !list.length;
		$('unknownlist').replaceChildren(...list.map(d => el('tr', {}, el('td', {}, d.ip || ''), el('td', {}, d.id), el('td', {}, d.version || ''))));
	}

	async function loadDevices() {
		try {
			const answer = await ask('getdevices');
			if (!Array.isArray(answer.devices)) throw new Error();
			state = answer;
		} catch (e) {
			say($('state'), T('ERROR'), 'error');
			return;
		}
		$('setup').hidden = !!state.configured || state.devices.some(d => d.key);
		drawState();
		drawTiles();
		drawUnknown();
	}

	// A device that does not answer once keeps its last values for a while
	async function loadStatus(id) {
		if (!state.server || !(id || state.devices.some(d => d.online && d.key))) return;
		let answer;
		try { answer = await ask('getstatus', id ? { id } : {}); } catch (e) { return; }
		for (const [device, status] of Object.entries(answer.status || {})) {
			const last = values[device];
			if (status.dps) values[device] = { dps: { ...(last && last.dps), ...status.dps }, missed: 0 };
			else if (last && last.dps && last.missed < 3) last.missed++;
			else values[device] = { error: status.error };
		}
		drawTiles();
		if (shown) drawValues();
	}

	async function set(id, point, value, control) {
		if (control) { control.disabled = true; control.setAttribute('aria-busy', 'true'); }
		say($('message'), '');
		say($('devicemessage'), '');
		const error = await ask('setdevice', { id, dp: point.dp, value: forServer(point, value) }).then(a => a.error, () => 1);
		if (error) {
			say($(shown ? 'devicemessage' : 'message'), T('SET_ERROR', nameOf(byId(id))), 'error');
		} else {
			await wait(600);
			await loadStatus(id);
		}
		if (control) { control.disabled = false; control.removeAttribute('aria-busy'); if (!shown) control.focus(); }
		if (shown) drawValues();
	}

	async function bridge(action, text) {
		const buttons = [$('restart'), $('stop')];
		buttons.forEach(b => { b.disabled = true; });
		say($('message'), T('WAIT'));
		let answer;
		try { answer = await askWithPin(action); } catch (e) { answer = { error: 1 }; }
		if (answer && !answer.error) {
			for (const id in values) delete values[id];
			await loadDevices();
			say($('message'), T(text), 'ok');
			loadStatus();
		} else {
			say($('message'), answer ? T('ERROR') : '', 'error');
		}
		buttons.forEach(b => { b.disabled = false; });
	}


	/* ---- Device in detail ---- */

	function openDevice(id) {
		const device = byId(id);
		shown = id;
		$('devicename').textContent = nameOf(device);
		$('deviceinfo').textContent = [device.product !== nameOf(device) && device.product, device.ip && T('IP', device.ip), device.version && T('VERSION', device.version), T('ID', device.id)].filter(Boolean).join(', ');
		say($('devicemessage'), '');
		$('values').replaceChildren();
		drawValues();
		const list = points(device);
		$('loxone').hidden = !list.length;
		$('point').replaceChildren(...list.map(p => el('option', { value: p.dp }, label(p))));
		const main = list.find(p => p.main) || list.find(p => p.value !== undefined);
		if (main) $('point').value = main.dp;
		drawCommands();
		$('device').showModal();
	}

	// Controls are only redrawn if nobody is using them
	function drawValues() {
		const device = byId(shown);
		if (!device) return;
		const s = summary(device);
		$('devicepicture').replaceChildren(picture(device, s.lit));
		const list = points(device);
		if (!(values[shown] || {}).dps) say($('devicemessage'), s.text);
		else if (!$('devicemessage').dataset.kind) say($('devicemessage'), '');
		if ($('values').contains(document.activeElement) && document.activeElement.matches('select, input')) {
			list.forEach(p => { const o = $('values').querySelector(`[data-dp="${CSS.escape(p.dp)}"] output`); if (o) o.textContent = show(p); });
			return;
		}
		const focus = $('values').contains(document.activeElement) && document.activeElement.closest('[data-dp]').dataset.dp;
		$('values').replaceChildren(...list.map(point => {
			const name = 'value' + point.dp;
			const row = el('div', { className: 'tt-value' }, el('span', { id: name }, label(point)));
			row.dataset.dp = point.dp;
			const r = point.range;
			const disabled = point.value === undefined;
			if (point.settable && point.type === 'Boolean') {
				const toggle = el('button', { type: 'button', className: 'tt-toggle', role: 'switch', disabled, 'aria-checked': point.value === true, 'aria-labelledby': name });
				toggle.onclick = () => set(shown, point, point.value !== true, toggle);
				row.append(toggle);
			} else if (point.settable && point.type === 'Enum' && Array.isArray(r.range)) {
				const select = el('select', { disabled, 'aria-labelledby': name }, ...r.range.map(v => el('option', { value: v }, v)));
				select.value = point.value;
				select.onchange = () => { select.blur(); set(shown, point, select.value, select); };
				row.append(select);
			} else {
				const output = el('output', {}, show(point));
				row.append(output);
				if (point.settable && point.type === 'Integer' && r.max > r.min) {
					const range = el('input', { type: 'range', min: r.min, max: r.max, step: r.step || 1, disabled, 'aria-labelledby': name });
					range.value = point.value;
					range.oninput = () => { output.textContent = show(point, Number(range.value)); };
					range.onchange = () => { range.blur(); set(shown, point, Number(range.value), range); };
					row.append(range);
				}
			}
			return row;
		}));
		if (focus) { const e = $('values').querySelector(`[data-dp="${CSS.escape(focus)}"] :is(button, input, select)`); if (e) e.focus(); }
	}

	// Names as the MQTT Gateway of the LoxBerry creates them: / and % become _,
	// and _ within the names of a JSON message becomes ##_
	function drawCommands() {
		const point = points(byId(shown)).find(p => p.dp === $('point').value);
		if (!point) return;
		const base = `publish ${state.topic}/set/${shown}/${point.code} `;
		const rows = [['INPUT', `${state.topic}/${shown}/status/`.replace(/[\/%]/g, '_') + point.code.replace(/#/g, '##').replace(/_/g, '##_').replace(/[\/%]/g, '_')]];
		const r = point.range;
		const hints = [];
		if (point.settable) {
			if (state.udpport) rows.push(['OUTPUT', `/dev/udp/${state.ip || location.hostname}/${state.udpport}`]);
			if (point.type === 'Boolean') rows.push(['COMMAND_ON', base + 'true'], ['COMMAND_OFF', base + 'false']);
			else if (point.type === 'Integer') rows.push(['COMMAND_VALUE', base + '<v.0>']);
			else rows.push(['COMMAND', base + forServer(point, Array.isArray(r.range) && r.range.length ? r.range[0] : show(point).replace('–', '…'))]);
			if (point.type === 'Integer' && r.max > r.min) hints.push(T('RANGE', r.min, r.max));
			if (point.type === 'Enum' && Array.isArray(r.range)) hints.push(T('CHOICE', r.range.join(', ')));
		}
		if (r.scale > 0) hints.push(T('SCALE', number(Math.pow(10, r.scale))));
		$('commands').replaceChildren(...rows.map(([key, text]) => {
			const button = el('button', { type: 'button', className: 'tt-btn' }, T('COPY'));
			button.onclick = () => copy(text, button);
			return el('div', {}, el('dt', {}, T(key)), el('dd', {}, el('code', {}, text), button));
		}));
		$('commandhint').textContent = hints.join(' ');
	}

	// The clipboard API is not available on http pages. The text field has to
	// be inside of the dialog, everything else cannot get the focus.
	function copy(text, button) {
		const field = el('textarea', { value: text, readOnly: true });
		field.style.cssText = 'position:fixed;top:0;opacity:0';
		button.parentNode.append(field);
		field.select();
		const done = document.execCommand('copy');
		field.remove();
		button.focus();
		button.textContent = T(done ? 'COPIED' : 'COPY_FAILED');
		setTimeout(() => { button.textContent = T('COPY'); }, 2000);
	}

	if ($('devicepage')) {
		$('device').onclose = () => { shown = null; };
		$('point').onchange = drawCommands;
		$('restart').onclick = () => bridge('restartbridge', 'BRIDGE_RESTARTED');
		$('stop').onclick = () => bridge('stopbridge', 'BRIDGE_HALTED');
		(async () => {
			await loadDevices();
			await loadStatus();
			for (let round = 1; ; round++) {
				await wait(10000);
				if (document.hidden || $('restart').disabled) continue;
				if (round % 2 === 0 || !state.server) await loadDevices();
				await loadStatus();
			}
		})();
	}


	/* ---- Page: settings ---- */

	const CHECKS = {
		serverPort: [v => /^\d+$/.test(v) && v >= 1 && v <= 65535, 'PORT_INVALID'],
		topic: [v => /^(?!.*\/\/.*)[^+#]+$/.test(v), 'TOPIC_INVALID'],
		pollingtime: [v => /^\d+$/.test(v) && v >= 1, 'POLLING_INVALID']
	};

	function valid(form) {
		for (const name in CHECKS) {
			const input = form.elements[name];
			if (!input) continue;
			input.value = input.value.trim();
			const ok = CHECKS[name][0](input.value);
			input.setAttribute('aria-invalid', !ok);
			if (!ok) {
				say(form.querySelector('.tt-msg'), T(CHECKS[name][1]), 'error');
				input.focus();
				return false;
			}
		}
		return true;
	}

	// Sends the form and calls done with the answer
	async function send(form, ajax, waiting, done) {
		const message = form.querySelector('.tt-msg');
		const buttons = [...form.querySelectorAll('.tt-actions button')];
		const data = {};
		form.querySelectorAll('input[name], select[name]').forEach(i => { data[i.name] = i.value.trim(); });
		buttons.forEach(b => { b.disabled = true; });
		say(message, T(waiting));
		let answer;
		try { answer = await askWithPin(ajax, data); } catch (e) { answer = { error: 1 }; }
		buttons.forEach(b => { b.disabled = false; });
		if (!answer) say(message, '');
		else done(answer, message);
	}

	async function loadVersions() {
		const cells = [$('currentversion'), $('availableversion')];
		cells.forEach(c => { c.textContent = T('LOADING'); });
		$('upgrade').disabled = true;
		const answer = await askWithPin('getversions').catch(() => null);
		const v = (answer && answer.versions) || {};
		const newer = Number(v.update_available) === 1;
		cells[0].textContent = v.current || T('NO_VERSION');
		cells[1].textContent = v.available || T('NO_VERSION');
		$('upgrade').disabled = !newer;
		$('upgrade').classList.toggle('tt-main', newer);
		const message = $('update').querySelector('.tt-msg');
		if (!message.dataset.kind) say(message, T(newer ? 'UPDATE_AVAILABLE' : v.current && v.available ? 'UPTODATE' : 'VERSIONS_UNKNOWN'));
	}

	async function openSettings() {
		let tuya, mqtt;
		try {
			tuya = await askWithPin('getconfig', { config: 'tinytuya' });
			if (!tuya) return;
			mqtt = await askWithPin('getconfig', { config: 'mqtt' }) || {};
		} catch (e) {
			say(document.querySelector('#locked .tt-state'), T('ERROR'), 'error');
			return;
		}
		for (const name of ['apiKey', 'apiSecret', 'apiDeviceID', 'apiRegion', 'serverPort']) if (tuya[name]) $(name).value = tuya[name];
		// An unknown region would leave the list empty
		if ($('apiRegion').selectedIndex < 0) $('apiRegion').append(el('option', { value: tuya.apiRegion, selected: true }, tuya.apiRegion));
		$('serverPort').value = $('serverPort').value || 8888;
		$('topic').value = mqtt.topic || 'tinytuya';
		$('pollingtime').value = mqtt.pollingtime || 5;
		$('locked').hidden = true;
		$('settings').hidden = false;
		const form = new URLSearchParams(location.search).get('form');
		if (form === 'mqtt' || form === 'update') $(form).scrollIntoView();
		loadVersions();
	}

	if ($('settingspage')) {
		$('unlock').onclick = openSettings;
		$('showsecret').onclick = () => {
			const secret = $('apiSecret'), show = secret.type === 'password';
			secret.type = show ? 'text' : 'password';
			$('showsecret').textContent = T(show ? 'HIDE' : 'SHOW');
			$('showsecret').setAttribute('aria-pressed', show);
		};
		$('tinytuya').onsubmit = event => {
			event.preventDefault();
			const form = event.target;
			if (valid(form)) send(form, 'savetinytuya', 'READING', (answer, message) => {
				if (answer.error) return say(message, T('SAVE_ERROR'), 'error');
				say(message, answer.cloud ? T('SAVED_DEVICES', answer.devices) : T('SAVED_NO_CLOUD'), answer.cloud ? 'ok' : 'error');
				form.querySelector('[data-restart]').hidden = false;
			});
		};
		$('mqtt').onsubmit = event => {
			event.preventDefault();
			const form = event.target;
			if (valid(form)) send(form, 'savemqtt', 'SAVING', (answer, message) => {
				if (answer.error) return say(message, T('SAVE_ERROR'), 'error');
				say(message, T('SAVED'), 'ok');
				form.querySelector('[data-restart]').hidden = false;
			});
		};
		$('update').onsubmit = event => {
			event.preventDefault();
			send(event.target, 'upgradetinytuya', 'UPGRADING', (answer, message) => {
				say(message, T(answer.error ? 'UPGRADE_ERROR' : 'UPGRADED'), answer.error ? 'error' : 'ok');
				loadVersions();
			});
		};
		document.querySelectorAll('[data-restart]').forEach(b => {
			b.onclick = () => send(b.form, 'restartbridge', 'WAIT', (answer, message) => {
				say(message, T(answer.error ? 'ERROR' : 'BRIDGE_RESTARTED'), answer.error ? 'error' : 'ok');
				if (!answer.error) b.hidden = true;
			});
		});
		openSettings();
	}
})();
