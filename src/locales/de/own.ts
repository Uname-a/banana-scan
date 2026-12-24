// SPDX-License-Identifier: AGPL-3.0-only
import type en from '../en/own'
import type { Translation } from '../../i18n'

// rebrand:off — names the app Banana Scan is a fork of
// Was Banana Scan zur App von ScanRuler hinzufügt.
// rebrand:on
export default {
  // ---- Was der Netz-Worker sagt, während er arbeitet ------------------------------
  'worker.curvature.progress': 'Die Krümmung wird gelesen — {percent}%…',

  // ---- Der virtuelle Messschieber (core/caliper) ---------------------------------
  'dim.type.caliper': 'Messschieber',
  'dim.type.caliper.hint': 'Zwei flache Messschenkel, die an einer Stelle um das Teil geschlossen oder gegen die Wände einer Lücke geöffnet werden — abgelesen, wo jeder zuerst anliegt, wie bei einem Messschieber in der Hand. Klicken Sie die Stelle auf dem Scan an; ein Element ist nicht nötig.',
  'dim.stem.caliper': 'Messschieber',
  'dim.label.caliper.outside': 'Messschieber außen',
  'dim.label.caliper.inside': 'Messschieber innen',
  'dim.detail.caliper': 'Unter Schenkel A: {spreadA} zwischen tief und hoch über {a} · unter Schenkel B: {spreadB} über {b}',
  'dim.detail.caliper.mean': 'Mittel zu Mittel {mean} · {rest}',
  'stage.caliper.first': 'Klicken Sie auf dem Scan an, wo der erste Schenkel anliegt — der zweite findet die Gegenseite selbst',
  'stage.caliper.second': 'Klicken Sie auf dem Scan an, wo der zweite Schenkel anliegt',
  'stage.caliper.ready': 'Eingabe oder Mittelklick fügt den Messschieber hinzu · ein Klick auf die Gegenseite setzt den zweiten Schenkel von Hand · Esc bricht ab',
  'stage.caliper.save': 'Eingabe oder Mittelklick speichert den Messschieber · ein Klick auf die Gegenseite setzt den zweiten Schenkel von Hand · Esc bricht ab',
  'caliper.mode': 'Art',
  'caliper.mode.outside': 'Außen',
  'caliper.mode.outside.title': 'Die Schenkel schließen von außen um das Teil: eine Breite, eine Wand, ein Durchmesser',
  'caliper.mode.inside': 'Innen',
  'caliper.mode.inside.title': 'Die Schenkel öffnen gegen die Wände einer Lücke: ein Schlitz, eine Nut, eine Bohrung',
  'caliper.direction': 'Richtung',
  'caliper.direction.normal': 'Senkrecht zur Fläche',
  'caliper.direction.along': 'Entlang {name}',
  'caliper.direction.square': 'Quer zu {name}',
  'caliper.direction.world': 'Entlang {axis}',
  'caliper.direction.chord': 'Zwischen den beiden Stellen',
  'caliper.width': 'Schenkelbreite',
  'caliper.width.title': 'Wie breit die Schenkel sind. Breite überbrücken Rillen und liegen auf deren Kämmen; schmale lesen die Fläche an der Stelle, und in einer runden Bohrung erreichen nur schmale die Wand.',
  'caliper.jaw.a': 'Schenkel A',
  'caliper.jaw.b': 'Schenkel B',
  'caliper.jaw.none': 'Scan anklicken',
  'caliper.jaw.put': 'auf dem Scan',
  'caliper.jaw.found': 'selbst gefunden',
  'caliper.jaw.byHand': 'von Hand gesetzt',
  'caliper.jaw.pick': 'Setzen',
  'caliper.jaw.picking': 'Scan anklicken…',
  'caliper.jaw.find': 'Neu suchen',
  'caliper.info': 'Ein <b>Messschieber</b> braucht kein Element: Zeigen Sie auf den Scan, um das Teil dort abzulesen, klicken Sie, um den ersten Schenkel anzusetzen, und die Gegenseite wird selbst gefunden. Er liegt wie ein Messschieber in der Hand auf den höchsten Punkten unter seinen Schenkeln; an einem verrauschten Scan liest er deshalb außen etwas zu viel und innen etwas zu wenig.',
  'caliper.points': { one: '{n} Punkt', other: '{n} Punkte' },
  'caliper.invalid.noScan': 'Es ist kein Scan da, der gelesen werden kann.',
  'caliper.invalid.notReady': 'Der Scan wird noch vorbereitet.',
  'caliper.invalid.noSpot': 'Klicken Sie die Stelle auf dem Scan an, an der der Messschieber angesetzt wird.',
  'caliper.invalid.width': 'Die Messschenkel brauchen eine Breite.',
  'caliper.invalid.element': 'Das Element, das die Richtung vorgibt, ist nicht verfügbar.',
  'caliper.invalid.direction': 'Hier gibt es keine Richtung, in der die Schenkel schließen könnten.',
  'caliper.invalid.noFarSide': 'Gerade gegenüber dieser Stelle liegt keine Gegenseite.',
  'caliper.invalid.noGap': 'Dieser Wand liegt keine andere gegenüber: Innen brauchen die Schenkel eine Lücke.',
  'caliper.invalid.sameSide': 'Die beiden Schenkel liegen nicht auf gegenüberliegenden Seiten — setzen Sie den zweiten gegenüber dem ersten an.',
  'caliper.invalid.nothing': 'Unter Schenkel {jaw} ist keine Fläche, die ihm zugewandt ist.',
  'caliper.warn.offFacing': 'Die beiden Stellen weichen um {angle} davon ab, einander zugewandt zu sein; der Messschieber steht deshalb auf der Linie zwischen ihnen.',
  'caliper.warn.tilt': 'Die Fläche unter Schenkel {jaw} liegt {angle} schräg zu ihm.',
  'caliper.warn.few': { one: 'Unter Schenkel {jaw} liegt nur {n} Punkt des Scans: Nehmen Sie einen breiteren Schenkel.', other: 'Unter Schenkel {jaw} liegen nur {n} Punkte des Scans: Nehmen Sie einen breiteren Schenkel.' },
  'caliper.warn.hollow': 'Die Wand ist unter Schenkel {jaw} hohl; er liegt an seinen Rändern an, {by} über der Mitte: Nehmen Sie einen schmaleren Schenkel.',
} satisfies Translation<typeof en>
