// SPDX-License-Identifier: AGPL-3.0-only
// Settings, the units asked of a file, the imprint and the support card.

export default {
  // ---- Settings -----------------------------------------------------------
  'settings.title': 'Settings',
  'settings.intro': 'How the instrument looks and behaves. Remembered in this browser — nothing here is a property of the part, and none of it is saved with a project.',
  // In a build that keeps nothing in the browser (app/focus.ts).
  'settings.intro.page': 'How the instrument looks and behaves. It holds for as long as this page is open: this tool keeps nothing in your browser.',
  /** A line width or mark size beside its slider. */
  'settings.px': '{value} px',

  'settings.units': 'Units',
  'settings.units.label': 'Lengths in',
  'settings.units.note': 'What is shown and typed. Files, projects and agent answers stay in millimetres.',

  // The units a length is shown in, and the units a file is read in.
  'units.name.mm': 'Millimetres',
  'units.name.cm': 'Centimetres',
  'units.name.m': 'Metres',
  'units.name.in': 'Inches',

  'settings.appearance': 'Appearance',
  'settings.uiTheme': 'Interface',
  'settings.uiTheme.note': 'Light or dark chassis. <b>System</b> follows the operating system\'s setting, and changes with it.',
  'theme.ui.light': 'Light',
  'theme.ui.dark': 'Dark',
  'theme.ui.system': 'System',

  'settings.viewTheme': 'Colour mode',
  'settings.viewTheme.note': '{hint}. What has been measured keeps its colour either way — the element tints and the deviation ramp are the same in both.',
  'theme.view.studio': 'Studio grey',
  'theme.view.studio.hint': 'Matt grey part, evenly lit',
  'theme.view.scanner': 'Scanner blue',
  'theme.view.scanner.hint': 'Glossy blue under a hard light — surface detail stands out',

  'settings.colormap': 'Colour map',
  'settings.colormap.note': '<b>{name}.</b> {hint}. Every map painted on the part, and the scale beside it, is drawn in it; the block at either end is what a reading past that end of the scale wears.',
  'settings.colormap.jet.hint': 'Blue through cyan, green and yellow to red, a saturated green in the middle — the inspection-software classic. Uneven in lightness, so cyan and yellow show as bands the part does not have',
  'settings.colormap.viridis.hint': 'Dark blue through teal and green to yellow. Perceptually uniform — an even step in the reading is an even step in colour — and as legible to colour-blind eyes and in greyscale',
  'settings.colormap.magma.hint': 'Black through purple and pink to pale cream. Perceptually uniform and colour-blind safe',
  'settings.colormap.plasma.hint': 'Indigo through magenta and orange to yellow — no black end. Perceptually uniform and colour-blind safe',
  'settings.colormap.inferno.hint': 'Black through purple, red and orange to pale yellow. Perceptually uniform and colour-blind safe',
  'settings.colormap.cividis.hint': 'Navy through grey to yellow, made to look the same to red–green colour blindness as to anyone else. Perceptually uniform',
  'settings.colormap.mako.hint': 'Black through deep blue and teal to mint. Perceptually uniform and colour-blind safe',
  'settings.colormap.rocket.hint': 'Black through purple and red to cream. Perceptually uniform and colour-blind safe',
  'settings.colormap.turbo.hint': 'A rainbow like jet, dark blue through green to dark red, but smooth — without the bands jet shows. Not for red–green colour blindness',

  'settings.crease': 'Sharp edges',
  'settings.crease.on': 'Always sharp',
  'settings.crease.auto': 'Auto — sharp on a CAD-like mesh',
  'settings.crease.off': 'Always smooth',
  'settings.crease.from': 'Sharp from',
  'settings.crease.note': 'Whether an edge of the scan is shaded as a crease, each face with its own normal, or smoothed across so a box looks pillowed — and from what angle between its two faces an edge counts as sharp. <b>Always sharp</b> draws a CAD mesh\'s faces flat and a scan\'s real edges — the rim of a bore, a step — as edges; noise seldom tips a scan\'s triangles that far, and if it still shows, a larger angle, 50° or 60°, leaves it smooth. <b>Auto</b> draws the creases only on a mesh that reads as a tessellation of CAD, a scan smooth all over. A reference part is always drawn sharp, from {deg}°.',

  'settings.navigation': 'Navigation',
  'settings.nav.scheme': 'Mouse controls',
  'settings.nav.spacemouse': 'A <b>3Dconnexion SpaceMouse</b> works beside any of these, in Chrome and Edge: push or pull the puck to zoom, slide it to pan, tilt, twist and roll it to turn the part. It connects the first time you touch it, and drives the view the mouse was last over.',
  // How each scheme moves the view, under the picker.
  'nav.scheme.bananascan.hint': 'left-drag orbit · right-drag pan · scroll zoom',
  'nav.scheme.fusion.hint': 'Shift+middle orbit · middle pan · scroll zoom (up = out)',
  'nav.scheme.inventor.hint': 'Shift+middle orbit · middle pan · scroll zoom (up = out)',
  'nav.scheme.bambu.hint': 'left-drag orbit · right-drag pan · scroll zoom',
  'nav.scheme.blender.hint': 'middle orbit · Shift+middle pan · scroll zoom',
  'nav.scheme.catia.hint': 'middle pan · middle+hold left/right orbit · middle+click left/right then drag zoom',
  'nav.scheme.freecad.hint': 'middle pan · middle+left orbit · scroll zoom',
  'nav.scheme.nx.hint': 'middle orbit · Shift+middle pan · Ctrl+middle zoom · scroll (up = out)',
  'nav.scheme.onshape.hint': 'right-drag orbit · middle pan · scroll zoom',
  'nav.scheme.rhino.hint': 'right-drag orbit · Shift+right pan · Ctrl+right zoom',
  'nav.scheme.sketchup.hint': 'middle orbit · Shift+middle pan · scroll zoom',
  'nav.scheme.solidedge.hint': 'middle orbit · Shift+middle pan · Alt+middle zoom',
  'nav.scheme.solidworks.hint': 'middle orbit · Ctrl+middle pan · Shift+middle zoom · scroll (up = out)',
  'nav.scheme.tinkercad.hint': 'right-drag orbit · middle pan · scroll zoom',

  'settings.puck.speed': 'SpaceMouse speed',
  'settings.puck.connected': 'Connected: <b>{name}</b>.',
  'settings.puck.notConnected': 'Not connected — touch the puck to connect it.',
  'settings.puck.reverse': 'Reverse',
  'settings.puck.reverse.aria': 'Reverse SpaceMouse axes',
  'settings.puck.axis.tx': 'Pan left/right',
  'settings.puck.axis.tz': 'Pan up/down',
  'settings.puck.axis.ty': 'Zoom',
  'settings.puck.axis.rx': 'Tilt',
  'settings.puck.axis.rz': 'Spin',
  'settings.puck.axis.ry': 'Roll',
  'settings.puck.note': 'By default the puck moves the part, the way the 3Dconnexion driver does. The browser reads the puck directly, so the driver\'s own speed and reversed axes do not reach here; set them here instead.',

  'settings.files': 'Files',
  'settings.files.revisions': '<b>Number saved projects</b> — Save Project suggests Part-001, Part-002 and so on, carrying on from the file that was opened, so no save takes the name of the one before. Off, every save suggests the project’s own name.',
  'settings.files.askUnits': '<b>Ask what units an STL is in</b> — the format carries none, and a part read at the wrong scale measures wrong in every number after. Off, every STL is read in the units below without asking.',
  'settings.files.stlUnits': 'STL import units',
  'settings.files.stlUnits.note': 'What an STL is read in when the question is off, and the answer the question offers first — the last one given. A PLY or OBJ is always read in millimetres; a STEP file says its own.',

  'settings.lines': 'Lines',
  'settings.lines.section': 'Section cuts',
  'settings.lines.section.note': 'How heavy a section\'s cut is drawn on the part in 3D Measure. The curves measured on its sheet follow in proportion.',
  'settings.lines.sheet': '2D fitted curves',
  'settings.lines.sheet.note': 'The lines, circles and splines fitted over a flatbed scan in 2D Measure, and the callouts drawn with them.',
  'settings.lines.marks': 'Points and grips',
  'settings.lines.marks.note': 'How large the marks that keep their size on the screen are drawn on the part: points, picked spots, the arrows and bars on an element being made, and the section\'s handle. Larger is easier to see and take hold of on a big screen; elements with a size of their own, such as cylinders and planes, keep it.',
  'settings.lines.edges': '2D edges',
  'settings.lines.edges.note': 'The edge chains the curves are fitted to — found in the scan, or cut by a section.',

  'settings.guidance': 'Guidance',
  'settings.hints': '<b>Guided hints</b> — ring the control to press next, until you have been through a workspace twice. Switching it back on starts the guidance over.',

  'settings.agents': 'Agents',
  'settings.agent.link': '<b>Local agent connection</b> — let an AI agent on this computer (Claude Code, Claude Desktop, Cursor …) drive this tab through its Banana Scan tools, the banana-scan-mcp server. You watch every step here and can undo it. <b>Your data no longer stays on this computer:</b> what the agent reads — measurements, reports, pictures of the part, file names, notes — is processed by the agent and goes to its model’s provider, unless the model runs on this computer. Banana Scan itself sends nothing anywhere; the connection is to 127.0.0.1.',
  'settings.agent.port': 'Port',
  'settings.agent.token': 'Token',
  'settings.agent.status.off': 'Off.',
  'settings.agent.status.waiting': 'Listening for the agent.',
  'settings.agent.status.connected': 'Connected to the agent.',
  'settings.agent.status.connected.version': 'Connected to the agent (banana-scan-mcp {version}).',
  'settings.agent.status.refused': 'Turned away by the agent.',
  'settings.agent.pair': '<code>node mcp/bin/banana-scan-mcp.js --pair</code>, run in the banana-scan folder, prints the port and the token, and a link that fills them in.',

  'settings.beta': 'Beta',
  'settings.beta.workspace': '<b>{name}</b> — {what}. A workspace still in beta: it may change, and work done in it may not open the same in a later version. Off, a project made with it keeps that work, untouched.',
  'settings.beta.plugin': '<b>{name}</b> — A workspace still in beta: it may change, and work done in it may not open the same in a later version. Off, a project made with it keeps that work, untouched.',
  'settings.beta.reload': 'Takes effect when the page is reloaded.',
  'settings.beta.reloadNow': 'Reload now',

  'settings.support': 'Credit to ScanRuler', // rebrand:keep
  'settings.support.card': '<b>Support card</b> — a card in the corner of the stage saying Banana Scan is built on ScanRuler, with CNC Kitchen’s store and tip links. Off unless switched on here; its × closes it for this visit.', // rebrand:keep
  'settings.support.ask': '<b>Big card on saving</b> — the same card in the middle of the screen after a save or an export, at most once in ten minutes. The file does not wait for it. Its "Don\'t show this again for a week" shows here as off until the week is over.',

  // ---- The units window: what an STL about to be opened is in ---------------
  'units.title': 'Units of {file}',
  'units.intro': 'An STL file carries no units — a 1 in it is whatever the program that wrote it meant. Say what this one is in and it is read in millimetres, like everything measured here.',
  'units.label': 'Coordinates in',
  'units.remember': '<b>Don\'t ask again</b> — read every STL in these units. Settings brings the question back.',
  'units.open': 'Open',

  // ---- The support card -----------------------------------------------------
  'support.thanks': 'Thanks for using Banana Scan!',
  'support.card': 'Banana Scan is built on <b>ScanRuler</b>, which CNC Kitchen makes and gives away free. If it saves you time, the store and tips below are what keep them making it.', // rebrand:keep
  'support.link.store': 'Visit CNCKitchen.STORE', // rebrand:keep
  'support.link.paypal': 'Send a tip on PayPal',
  'support.link.kofi': 'Send a tip on Ko-fi',
  'support.ask.title': 'Thanks for using Banana Scan!',
  'support.ask': 'Your file is on its way. Banana Scan is built on ScanRuler, which CNC Kitchen makes and gives away free — their <store>store</store> is what keeps them making it.', // rebrand:keep
  'support.ask.off': 'Don\'t show this again for a week',
  'support.ask.close': 'Close & Continue',

  // ---- About and privacy ----------------------------------------------------
  // Banana Scan's own: what it is and where it comes from, its license, and what
  // it keeps and fetches. Whoever serves it to the public adds their own
  // operator details (docs/upstream.md).
  'imprint.title': 'About & Privacy',
  'imprint.version': 'Banana Scan v{version} — quote the number when reporting a problem.',
  'imprint.about': 'About',
  'imprint.origin': 'Banana Scan is a modified version of <upstream>ScanRuler</upstream> by Stefan Hermann (CNC Kitchen), changed from its version 0.11.2 on 13 November 2026. It is not made or endorsed by CNC Kitchen; ScanRuler and CNC Kitchen are their trademarks.', // rebrand:keep
  'imprint.license': 'Copyright © 2026 Stefan Hermann and the Banana Scan contributors. Banana Scan is free software under the <agpl>GNU Affero General Public License, version 3</agpl> (AGPL-3.0-only), and comes with no warranty. Its <source>source code</source> is under the same license.',
  // The window in a build that is one tool on another site (app/focus.ts):
  // the tool by its own name, and the site's pages for the rest.
  'imprint.version.tool': '{name} v{version} — quote the number when reporting a problem.',
  'imprint.site': 'This tool is part of {site}. That site’s <imprint>imprint</imprint> and <privacy>privacy policy</privacy> cover it.',
  'imprint.site.local': 'Your files are processed entirely in your browser and are never uploaded.',
  'imprint.site.local.nothingKept': 'Your files are processed entirely in your browser and are never uploaded. The tool keeps nothing on your device: no cookies, no settings, no copy of your work.',
  'imprint.thirdParty': 'Third-party software',
  'imprint.privacy': 'Privacy',
  'imprint.local': 'Your scans, reference models, fitted elements and every measurement made from them are processed entirely in your browser and are never uploaded. So that unsaved work survives a closed or crashed tab, a recovery copy of it, the files included, is kept on your device in your browser’s IndexedDB storage. Copies left by closed tabs are offered back when you open Banana Scan again, and are deleted when you discard them, after 14 days, once more than ten have built up, or when you clear this site’s data in your browser. The one exception is the optional agent connection: if you switch it on and accept its warning, what the AI agent you connected reads is processed by that agent and, unless its model runs on your computer, by the model’s provider, under that provider’s terms. Banana Scan itself sends none of this anywhere and has no part in that processing.',
  'imprint.storage': 'Besides that recovery copy, this tool stores your settings on your device, in your browser’s localStorage: preferences such as the navigation scheme, colours, units, export and fit options, the guided hints and the Beta switch, and, if you use the agent connection, its port and the token that pairs it with the agent server — those two also in the tab’s sessionStorage, so each tab keeps its own pairing. No personal data is stored.',
  'imprint.links': 'A link that opens a file (an address with <code>?open=</code> or <code>/s/</code>) makes your browser fetch that file from where the link points: for <code>/s/</code> the file store this copy was built with, if it has one, and for <code>?open=</code> any server the link names, which may belong to someone else and sees your IP address as any website does.',
  'imprint.server': 'The server this page comes from may log what your browser asks it for — your IP address, the time and the files fetched — as any web server can. Banana Scan has no cookies, analytics or tracking of its own.',
  'imprint.external': 'Links to other websites — GitHub, and, if you switch on the card crediting ScanRuler, CNC Kitchen’s store, PayPal and Ko-fi — lead to sites with their own privacy policies.', // rebrand:keep
} as const
