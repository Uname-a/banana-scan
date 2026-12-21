// SPDX-License-Identifier: AGPL-3.0-only
import type en from '../en/settings'
import type { Translation } from '../../i18n'

// Einstellungen, die Einheitenabfrage beim Öffnen, das Impressum und die Unterstützer-Karte.
export default {
  // ---- Einstellungen ------------------------------------------------------
  'settings.title': 'Einstellungen',
  'settings.intro': 'Wie das Instrument aussieht und sich verhält. Wird in diesem Browser gemerkt — nichts davon ist eine Eigenschaft des Bauteils, und nichts davon wird mit einem Projekt gespeichert.',
  'settings.intro.page': 'Wie das Instrument aussieht und sich verhält. Gilt, solange diese Seite offen ist: Dieses Werkzeug speichert nichts in deinem Browser.',
  'settings.px': '{value} px',

  'settings.units': 'Einheiten',
  'settings.units.label': 'Längen in',
  'settings.units.note': 'Was angezeigt und eingetippt wird. Dateien, Projekte und Antworten an Agenten bleiben in Millimetern.',

  'units.name.mm': 'Millimeter',
  'units.name.cm': 'Zentimeter',
  'units.name.m': 'Meter',
  'units.name.in': 'Zoll',

  'settings.appearance': 'Darstellung',
  'settings.uiTheme': 'Oberfläche',
  'settings.uiTheme.note': 'Helles oder dunkles Gehäuse. <b>System</b> folgt der Einstellung des Betriebssystems und wechselt mit ihr.',
  'theme.ui.light': 'Hell',
  'theme.ui.dark': 'Dunkel',
  'theme.ui.system': 'System',

  'settings.viewTheme': 'Farbmodus',
  'settings.viewTheme.note': '{hint}. Was gemessen wurde, behält in beiden seine Farbe — die Farben der Elemente und die Abweichungsskala sind dieselben.',
  'theme.view.studio': 'Studiograu',
  'theme.view.studio.hint': 'Mattgraues Bauteil, gleichmäßig beleuchtet',
  'theme.view.scanner': 'Scannerblau',
  'theme.view.scanner.hint': 'Glänzendes Blau unter hartem Licht — Details der Oberfläche treten hervor',

  'settings.colormap': 'Farbskala',
  'settings.colormap.note': '<b>{name}.</b> {hint}. Jede Karte auf dem Bauteil und die Skala daneben werden darin gezeichnet; der Block an jedem Ende ist die Farbe eines Messwerts jenseits dieses Skalenendes.',
  'settings.colormap.jet.hint': 'Blau über Cyan, Grün und Gelb nach Rot, mit einem satten Grün in der Mitte — der Klassiker der Prüfsoftware. Ungleichmäßig in der Helligkeit, sodass Cyan und Gelb als Bänder erscheinen, die das Bauteil nicht hat',
  'settings.colormap.viridis.hint': 'Dunkelblau über Blaugrün und Grün nach Gelb. Wahrnehmungstreu — ein gleicher Schritt im Messwert ist ein gleicher Schritt in der Farbe — und auch für Farbenblinde und in Graustufen gut lesbar',
  'settings.colormap.magma.hint': 'Schwarz über Violett und Rosa nach hellem Creme. Wahrnehmungstreu und für Farbenblinde geeignet',
  'settings.colormap.plasma.hint': 'Indigo über Magenta und Orange nach Gelb — ohne schwarzes Ende. Wahrnehmungstreu und für Farbenblinde geeignet',
  'settings.colormap.inferno.hint': 'Schwarz über Violett, Rot und Orange nach hellem Gelb. Wahrnehmungstreu und für Farbenblinde geeignet',
  'settings.colormap.cividis.hint': 'Marineblau über Grau nach Gelb, so gemacht, dass sie bei Rot-Grün-Schwäche genauso aussieht wie für alle anderen. Wahrnehmungstreu',
  'settings.colormap.mako.hint': 'Schwarz über tiefes Blau und Blaugrün nach Mint. Wahrnehmungstreu und für Farbenblinde geeignet',
  'settings.colormap.rocket.hint': 'Schwarz über Violett und Rot nach Creme. Wahrnehmungstreu und für Farbenblinde geeignet',
  'settings.colormap.turbo.hint': 'Ein Regenbogen wie Jet, von Dunkelblau über Grün nach Dunkelrot, aber glatt — ohne die Bänder, die Jet zeigt. Nichts für Rot-Grün-Schwäche',

  'settings.crease': 'Scharfe Kanten',
  'settings.crease.on': 'Immer scharf',
  'settings.crease.auto': 'Auto — scharf bei einem CAD-artigen Netz',
  'settings.crease.off': 'Immer glatt',
  'settings.crease.from': 'Scharf ab',
  'settings.crease.note': 'Ob eine Kante des Scans als Knick schattiert wird, jede Fläche mit ihrer eigenen Normalen, oder darüber hinweg geglättet, sodass ein Quader wie ein Kissen aussieht — und ab welchem Winkel zwischen ihren beiden Flächen eine Kante als scharf gilt. <b>Immer scharf</b> zeichnet die Flächen eines CAD-Netzes eben und die echten Kanten eines Scans — den Rand einer Bohrung, eine Stufe — als Kanten; Rauschen kippt die Dreiecke eines Scans selten so weit, und falls es doch sichtbar wird, lässt ein größerer Winkel, 50° oder 60°, es glatt. <b>Auto</b> zeichnet die Knicke nur bei einem Netz, das nach einer Tessellierung aus dem CAD aussieht, einen Scan überall glatt. Eine Referenz wird immer scharf gezeichnet, ab {deg}°.',

  'settings.navigation': 'Navigation',
  'settings.nav.scheme': 'Maussteuerung',
  'settings.nav.spacemouse': 'Eine <b>3Dconnexion SpaceMouse</b> funktioniert neben jeder davon, in Chrome und Edge: Drück oder zieh die Kappe zum Zoomen, schieb sie zum Verschieben, kipp, dreh und roll sie, um das Bauteil zu drehen. Sie verbindet sich, sobald du sie zum ersten Mal berührst, und steuert die Ansicht, über der die Maus zuletzt war.',
  'nav.scheme.bananascan.hint': 'Links ziehen: drehen · rechts ziehen: verschieben · Mausrad: zoomen',
  'nav.scheme.fusion.hint': 'Umschalt+Mitte: drehen · Mitte: verschieben · Mausrad: zoomen (hoch = heraus)',
  'nav.scheme.inventor.hint': 'Umschalt+Mitte: drehen · Mitte: verschieben · Mausrad: zoomen (hoch = heraus)',
  'nav.scheme.bambu.hint': 'Links ziehen: drehen · rechts ziehen: verschieben · Mausrad: zoomen',
  'nav.scheme.blender.hint': 'Mitte: drehen · Umschalt+Mitte: verschieben · Mausrad: zoomen',
  'nav.scheme.catia.hint': 'Mitte: verschieben · Mitte+links/rechts halten: drehen · Mitte+Klick links/rechts, dann ziehen: zoomen',
  'nav.scheme.freecad.hint': 'Mitte: verschieben · Mitte+links: drehen · Mausrad: zoomen',
  'nav.scheme.nx.hint': 'Mitte: drehen · Umschalt+Mitte: verschieben · Strg+Mitte: zoomen · Mausrad (hoch = heraus)',
  'nav.scheme.onshape.hint': 'Rechts ziehen: drehen · Mitte: verschieben · Mausrad: zoomen',
  'nav.scheme.rhino.hint': 'Rechts ziehen: drehen · Umschalt+rechts: verschieben · Strg+rechts: zoomen',
  'nav.scheme.sketchup.hint': 'Mitte: drehen · Umschalt+Mitte: verschieben · Mausrad: zoomen',
  'nav.scheme.solidedge.hint': 'Mitte: drehen · Umschalt+Mitte: verschieben · Alt+Mitte: zoomen',
  'nav.scheme.solidworks.hint': 'Mitte: drehen · Strg+Mitte: verschieben · Umschalt+Mitte: zoomen · Mausrad (hoch = heraus)',
  'nav.scheme.tinkercad.hint': 'Rechts ziehen: drehen · Mitte: verschieben · Mausrad: zoomen',

  'settings.puck.speed': 'SpaceMouse-Tempo',
  'settings.puck.connected': 'Verbunden: <b>{name}</b>.',
  'settings.puck.notConnected': 'Nicht verbunden — berühr die Kappe, um sie zu verbinden.',
  'settings.puck.reverse': 'Umkehren',
  'settings.puck.reverse.aria': 'SpaceMouse-Achsen umkehren',
  'settings.puck.axis.tx': 'Links/rechts verschieben',
  'settings.puck.axis.tz': 'Hoch/runter verschieben',
  'settings.puck.axis.ty': 'Zoomen',
  'settings.puck.axis.rx': 'Kippen',
  'settings.puck.axis.rz': 'Drehen',
  'settings.puck.axis.ry': 'Rollen',
  'settings.puck.note': 'Standardmäßig bewegt die Kappe das Bauteil, so wie es der 3Dconnexion-Treiber tut. Der Browser liest die Kappe direkt aus, deshalb kommen Tempo und umgekehrte Achsen aus dem Treiber hier nicht an; stell sie stattdessen hier ein.',

  'settings.files': 'Dateien',
  'settings.files.revisions': '<b>Gespeicherte Projekte nummerieren</b> — „Projekt speichern“ schlägt Bauteil-001, Bauteil-002 und so weiter vor und zählt von der geöffneten Datei aus weiter, sodass kein Speichern den Namen des vorigen bekommt. Ausgeschaltet schlägt jedes Speichern den eigenen Namen des Projekts vor.',
  'settings.files.askUnits': '<b>Nach den Einheiten einer STL fragen</b> — das Format kennt keine, und ein im falschen Maßstab gelesenes Bauteil misst danach in jeder Zahl falsch. Ausgeschaltet wird jede STL ohne Nachfrage in den Einheiten unten gelesen.',
  'settings.files.stlUnits': 'Einheiten beim STL-Import',
  'settings.files.stlUnits.note': 'Worin eine STL gelesen wird, wenn die Frage ausgeschaltet ist, und die Antwort, die die Frage zuerst anbietet — die zuletzt gegebene. Eine PLY oder OBJ wird immer in Millimetern gelesen; eine STEP-Datei nennt ihre Einheit selbst.',

  'settings.lines': 'Linien',
  'settings.lines.section': 'Schnittlinien',
  'settings.lines.section.note': 'Wie kräftig die Linie eines Schnitts in 3D-Messen auf dem Bauteil gezeichnet wird. Die auf seinem Blatt gemessenen Kurven folgen im selben Verhältnis.',
  'settings.lines.sheet': 'Eingepasste 2D-Kurven',
  'settings.lines.sheet.note': 'Die Linien, Kreise und Splines, die in 2D-Messen über einen Flachbettscan eingepasst werden, und die Beschriftungen dazu.',
  'settings.lines.marks': 'Punkte und Griffe',
  'settings.lines.marks.note': 'Wie groß die Markierungen auf dem Bauteil gezeichnet werden, die ihre Größe am Bildschirm behalten: Punkte, angeklickte Stellen, die Pfeile und Balken an einem Element in Arbeit und der Griff des Schnitts. Größer ist auf einem großen Bildschirm leichter zu sehen und zu greifen; Elemente mit eigener Größe, etwa Zylinder und Ebenen, behalten sie.',
  'settings.lines.edges': '2D-Kanten',
  'settings.lines.edges.note': 'Die Kantenzüge, an die die Kurven eingepasst werden — im Scan gefunden oder von einem Schnitt geschnitten.',

  'settings.guidance': 'Anleitung',
  'settings.hints': '<b>Geführte Hinweise</b> — umranden das Bedienelement, das als Nächstes dran ist, bis du einen Arbeitsbereich zweimal durchlaufen hast. Wieder einschalten beginnt die Anleitung von vorn.',

  'settings.agents': 'Agenten',
  'settings.agent.link': '<b>Lokale Agentenverbindung</b> — lässt einen KI-Agenten auf diesem Computer (Claude Code, Claude Desktop, Cursor …) diesen Tab über seine Banana Scan-Werkzeuge steuern, den Server banana-scan-mcp. Du siehst hier jeden Schritt und kannst ihn rückgängig machen. <b>Deine Daten bleiben dann nicht mehr auf diesem Computer:</b> Was der Agent liest — Messwerte, Berichte, Bilder des Bauteils, Dateinamen, Notizen —, wird vom Agenten verarbeitet und geht an den Anbieter seines Modells, es sei denn, das Modell läuft auf diesem Computer. Banana Scan selbst sendet nichts irgendwohin; die Verbindung geht an 127.0.0.1.',
  'settings.agent.port': 'Port',
  'settings.agent.token': 'Token',
  'settings.agent.status.off': 'Aus.',
  'settings.agent.status.waiting': 'Wartet auf den Agenten.',
  'settings.agent.status.connected': 'Mit dem Agenten verbunden.',
  'settings.agent.status.connected.version': 'Mit dem Agenten verbunden (banana-scan-mcp {version}).',
  'settings.agent.status.refused': 'Vom Agenten abgewiesen.',
  'settings.agent.pair': '<code>node mcp/bin/banana-scan-mcp.js --pair</code>, im banana-scan-Ordner ausgeführt, gibt den Port und das Token aus und einen Link, der beide einträgt.',

  'settings.beta': 'Beta',
  'settings.beta.workspace': '<b>{name}</b> — {what}. Ein Arbeitsbereich, der noch in der Beta ist: Er kann sich ändern, und was darin gemacht wurde, öffnet sich in einer späteren Version womöglich nicht genauso. Ausgeschaltet behält ein damit erstelltes Projekt diese Arbeit unverändert.',
  'settings.beta.plugin': '<b>{name}</b> — Ein Arbeitsbereich, der noch in der Beta ist: Er kann sich ändern, und was darin gemacht wurde, öffnet sich in einer späteren Version womöglich nicht genauso. Ausgeschaltet behält ein damit erstelltes Projekt diese Arbeit unverändert.',
  'settings.beta.reload': 'Wirkt, sobald die Seite neu geladen wird.',
  'settings.beta.reloadNow': 'Jetzt neu laden',

  'settings.support': 'Dank an ScanRuler', // rebrand:keep
  'settings.support.card': '<b>Unterstützer-Karte</b> — eine Karte in der Ecke der Ansicht, die sagt, dass Banana Scan auf ScanRuler aufbaut, mit den Links zu CNC Kitchens Shop und Trinkgeldkassen. Aus, solange sie hier nicht eingeschaltet wird; ihr × schließt sie für diesen Besuch.', // rebrand:keep
  'settings.support.ask': '<b>Große Karte beim Speichern</b> — dieselbe Karte in der Mitte des Bildschirms nach einem Speichern oder Export, höchstens einmal in zehn Minuten. Die Datei wartet nicht darauf. Ihr „Eine Woche lang nicht mehr anzeigen“ steht hier als aus, bis die Woche um ist.',

  // ---- Das Einheitenfenster: worin eine STL vorliegt, die geöffnet wird -----
  'units.title': 'Einheiten von {file}',
  'units.intro': 'Eine STL-Datei kennt keine Einheiten — eine 1 darin ist, was das Programm, das sie geschrieben hat, damit meinte. Sag, worin diese vorliegt, und sie wird in Millimetern gelesen, wie alles, was hier gemessen wird.',
  'units.label': 'Koordinaten in',
  'units.remember': '<b>Nicht mehr fragen</b> — jede STL in diesen Einheiten lesen. Die Einstellungen bringen die Frage zurück.',
  'units.open': 'Öffnen',

  // ---- Die Unterstützer-Karte -----------------------------------------------
  'support.thanks': 'Danke, dass du Banana Scan nutzt!',
  'support.card': 'Banana Scan baut auf <b>ScanRuler</b> auf, das CNC Kitchen entwickelt und kostenlos bereitstellt. Wenn es dir Zeit spart: Der Shop und die Trinkgelder unten ermöglichen es ihnen, weiter daran zu arbeiten.', // rebrand:keep
  'support.link.store': 'CNCKitchen.STORE besuchen', // rebrand:keep
  'support.link.paypal': 'Trinkgeld über PayPal',
  'support.link.kofi': 'Trinkgeld über Ko-fi',
  'support.ask.title': 'Danke, dass du Banana Scan nutzt!',
  'support.ask': 'Deine Datei ist unterwegs. Banana Scan baut auf ScanRuler auf, das CNC Kitchen entwickelt und kostenlos bereitstellt — ihr <store>Shop</store> ermöglicht es ihnen, weiter daran zu arbeiten.', // rebrand:keep
  'support.ask.off': 'Eine Woche lang nicht mehr anzeigen',
  'support.ask.close': 'Schließen & weiter',

  // ---- Impressum und Datenschutzerklärung -----------------------------------
  'imprint.title': 'Über Banana Scan & Datenschutz',
  'imprint.version': 'Banana Scan v{version} — nenn die Nummer, wenn du ein Problem meldest.',
  'imprint.about': 'Über Banana Scan',
  'imprint.origin': 'Banana Scan ist eine veränderte Fassung von <upstream>ScanRuler</upstream> von Stefan Hermann (CNC Kitchen), geändert ab dessen Version 0.11.2 am 13. November 2026. Es wird nicht von CNC Kitchen hergestellt oder unterstützt; ScanRuler und CNC Kitchen sind deren Marken.', // rebrand:keep
  'imprint.license': 'Copyright © 2026 Stefan Hermann und die Mitwirkenden an Banana Scan. Banana Scan ist freie Software unter der <agpl>GNU Affero General Public License, Version 3</agpl> (AGPL-3.0-only) und kommt ohne jede Gewährleistung. Sein <source>Quellcode</source> steht unter derselben Lizenz.',
  'imprint.version.tool': '{name} v{version} — nenn die Nummer, wenn du ein Problem meldest.',
  'imprint.site': 'Dieses Werkzeug ist Teil von {site}. Es gelten das <imprint>Impressum</imprint> und die <privacy>Datenschutzerklärung</privacy> dieser Seite.',
  'imprint.site.local': 'Deine Dateien werden vollständig in deinem Browser verarbeitet und nie hochgeladen.',
  'imprint.site.local.nothingKept': 'Deine Dateien werden vollständig in deinem Browser verarbeitet und nie hochgeladen. Das Werkzeug speichert nichts auf deinem Gerät: keine Cookies, keine Einstellungen, keine Kopie deiner Arbeit.',
  'imprint.thirdParty': 'Software von Dritten',
  'imprint.privacy': 'Datenschutz',
  'imprint.local': 'Deine Scans, Referenzmodelle, eingepassten Elemente und alle daraus gewonnenen Messwerte werden vollständig in deinem Browser verarbeitet und nie hochgeladen. Damit ungespeicherte Arbeit einen geschlossenen oder abgestürzten Tab übersteht, wird eine Wiederherstellungskopie davon, einschließlich der Dateien, auf deinem Gerät im IndexedDB-Speicher deines Browsers abgelegt. Kopien, die geschlossene Tabs hinterlassen haben, werden dir angeboten, wenn du Banana Scan wieder öffnest, und gelöscht, wenn du sie verwirfst, nach 14 Tagen, sobald sich mehr als zehn angesammelt haben oder wenn du die Daten dieser Seite in deinem Browser löschst. Die einzige Ausnahme ist die optionale Agentenverbindung: Wenn du sie einschaltest und ihre Warnung annimmst, wird das, was der von dir verbundene KI-Agent liest, von diesem Agenten verarbeitet und — sofern sein Modell nicht auf deinem Computer läuft — vom Anbieter des Modells, zu dessen Bedingungen. Banana Scan selbst sendet nichts davon irgendwohin und ist an dieser Verarbeitung nicht beteiligt.',
  'imprint.storage': 'Neben dieser Wiederherstellungskopie speichert das Werkzeug deine Einstellungen auf deinem Gerät, im localStorage deines Browsers: Vorlieben wie das Navigationsschema, Farben, Einheiten, Export- und Einpassoptionen, die geführten Hinweise und den Beta-Schalter, und — falls du die Agentenverbindung nutzt — ihren Port und das Token, das sie mit dem Agentenserver koppelt; diese beiden auch im sessionStorage des Tabs, sodass jeder Tab seine eigene Kopplung behält. Es werden keine personenbezogenen Daten gespeichert.',
  'imprint.links': 'Ein Link, der eine Datei öffnet (eine Adresse mit <code>?open=</code> oder <code>/s/</code>), lässt deinen Browser diese Datei von dort abrufen, wohin der Link zeigt: bei <code>/s/</code> vom Dateispeicher, mit dem diese Kopie gebaut wurde, falls sie einen hat, bei <code>?open=</code> von einem beliebigen Server, den der Link nennt — er kann jemand anderem gehören und sieht deine IP-Adresse wie jede Website.',
  'imprint.server': 'Der Server, von dem diese Seite kommt, kann protokollieren, was dein Browser von ihm abruft — deine IP-Adresse, die Zeit und die abgerufenen Dateien —, wie es jeder Webserver kann. Banana Scan selbst hat keine Cookies, keine Analysewerkzeuge und kein Tracking.',
  'imprint.external': 'Links zu anderen Websites — GitHub und, wenn du die Karte einschaltest, die ScanRuler würdigt, CNC Kitchens Shop, PayPal und Ko-fi — führen zu Seiten mit eigenen Datenschutzerklärungen.', // rebrand:keep
} satisfies Translation<typeof en>
