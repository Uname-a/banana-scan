// SPDX-License-Identifier: AGPL-3.0-only
import type en from '../en/own'
import type { Translation } from '../../i18n'

// rebrand:off — names the app Banana Scan is a fork of
// Was Banana Scan zur App von ScanRuler hinzufügt.
// rebrand:on
export default {
  // ---- Was der Netz-Worker sagt, während er arbeitet ------------------------------
  'worker.curvature.progress': 'Die Krümmung wird gelesen — {percent}%…',

  // ---- Geradheit, Position und Lauf ---------------------------------------------
  'dim.group.runout': 'Lauf',
  'tol.info.seen': 'Geradheit und Lauf lesen den Scan Schnitt für Schnitt. Wo einige davon nicht ganz erfasst sind, ist der Wert der kleinste, der es sein kann, mit ≥ geschrieben: Über der Grenze ist das Teil schlecht, darunter lässt sich nichts entscheiden.',
  'limit.open': 'nicht entscheidbar: zu wenig erfasst, um es für gut zu befinden',

  'tol.type.form-straightness': 'Geradheit der Linien',
  'tol.type.form-straightness.hint': 'Wie weit die Linien der Oberfläche von einer Geraden abweichen: bei einer Wand die Linien längs ihrer Achse, bei einer Fläche die längs und quer zum Flächenstück. Es zählt die schlechteste einzelne Linie.',
  'tol.type.form-straightness-axis': 'Geradheit einer Achse',
  'tol.type.form-straightness-axis.hint': 'Wie weit die Achse einer Bohrung oder eines Stifts sich biegt: der Durchmesser des engsten Zylinders, der die Mittelpunkte ihrer Schnitte fasst.',
  'tol.type.loc-position': 'Position',
  'tol.type.loc-position.hint': 'Wie weit das Merkmal von dort weg liegt, wo die Zeichnung es hinsetzt, im System seiner Bezüge: das Doppelte der größten Abweichung. Ohne Bezüge ist es das Koordinatensystem des Teils.',
  'tol.type.runout-circular': 'Rundlauf / Planlauf',
  'tol.type.runout-circular.hint': 'Was eine Messuhr an der Oberfläche bei einer Umdrehung um die Bezugsachse anzeigt, im schlechtesten einzelnen Schnitt.',
  'tol.type.runout-total': 'Gesamtlauf',
  'tol.type.runout-total.hint': 'Was eine Messuhr über die ganze Oberfläche zusammen anzeigt, an ihr entlang geführt, während das Teil sich um die Bezugsachse dreht.',

  'tol.slot.datumA': 'Bezug A',
  'tol.slot.datumB': 'Bezug B',
  'tol.slot.datumC': 'Bezug C',
  'tol.position': 'Theoretisch genaue Lage',
  'tol.position.coord': 'Soll {axis}',
  'tol.position.info.frame': 'Bezug A legt Z fest: Bei einer Fläche läuft Z von ihr ins Teil hinein, eine Achse ist selbst Z. B und C legen der Reihe nach fest, was A offen lässt: X läuft von einer Fläche quer zu Z ins Teil hinein, längs einer Achse quer zu Z oder zu einer zweiten Bohrung hin.',
  'tol.position.info.held': 'Trage ein, woran die Zeichnung das Merkmal festmacht: die zwei Koordinaten quer zu einer Achse, die eine senkrecht zu einer Fläche, bis zu drei bei einem Punkt. Die Vorschau sagt, wo das Merkmal jetzt liegt.',
  'tol.position.dir': 'Sollrichtung',
  'tol.position.dir.nearest': 'die nächste Achse',
  'tol.position.dir.typed': 'eingegeben',
  'tol.position.dir.part': 'Richtung {axis}',
  'tol.freedom.x': 'X',
  'tol.freedom.y': 'Y',
  'tol.freedom.z': 'Z',
  'tol.freedom.turn': 'die Drehung um Z',
  'tol.join.list': '{a}, {b}',

  'tol.invalid.kind.form-straightness': 'Geradheit der Linien ist eine Eigenschaft eines Zylinders, eines Kegels oder einer Ebene.',
  'tol.invalid.kind.form-straightness-axis': 'Geradheit einer Achse ist eine Eigenschaft eines Zylinders oder eines Kegels.',
  'tol.invalid.kind.runout-circular': 'Rund- und Planlauf werden an einem Zylinder, einem Kegel oder einer Ebene gelesen.',
  'tol.invalid.kind.runout-total': 'Gesamtlauf wird an einem Zylinder oder einer Ebene gelesen.',
  'tol.invalid.noSurface': 'Das Merkmal hat keine gemessene Oberfläche: Es wurde konstruiert, oder seine Einpassung ist noch nicht da.',
  'tol.invalid.fewPoints': 'Nicht entscheidbar: Der Scan hat auf dieser Fläche zu wenige Punkte, um einer Linie zu folgen.',
  'tol.invalid.noLine': 'Nicht entscheidbar: Keine Linie der Wand ist über ihre Länge mit genug Punkten erfasst.',
  'tol.invalid.noCentres': 'Nicht entscheidbar: Weniger als drei Schnitte sind über eine halbe Umdrehung mit genug Punkten erfasst, um ihren Mittelpunkt festzulegen.',
  'tol.invalid.noTurn': 'Nicht entscheidbar: Kein Schnitt der Oberfläche ist ringsum mit genug Punkten erfasst.',
  'tol.invalid.notTurned': 'Das Merkmal dreht sich nicht um diese Bezugsachse: Es steht mehr als 10° schräg zu ihr, oder die Achse läuft außerhalb.',
  'tol.invalid.datum.primary': 'Bezug {datum} hat keine Richtung: Zuerst muss eine Fläche oder eine Achse kommen.',
  'tol.invalid.datum.redundant': 'Bezug {datum} legt nichts fest, was die Bezüge vor ihm offen lassen.',
  'tol.invalid.datumsOpen': 'Die Bezüge lassen offen, woran die Position hängt: {open}. Füge einen Bezug hinzu, der es festlegt.',
  'tol.invalid.position': 'Gib die theoretisch genaue Lage ein: {coords}. Das Merkmal liegt bei {at}.',
  'tol.invalid.oblique': 'Das Merkmal steht {angle} schräg zur nächsten Achse des Bezugssystems: Gib seine Sollrichtung an.',
  'tol.invalid.noDirection': 'Gib eine Sollrichtung ein: Alle drei Anteile sind null.',

  'tol.warn.unseen.turns': { one: '{n} von {of} Schnitten ist nicht ringsum erfasst: Der Lauf ist mindestens so groß.', other: '{n} von {of} Schnitten sind nicht ringsum erfasst: Der Lauf ist mindestens so groß.' },
  'tol.warn.unseen.lines': { one: '{n} von {of} Linien ist nicht über ihre Länge erfasst: Die Geradheit ist mindestens so groß.', other: '{n} von {of} Linien sind nicht über ihre Länge erfasst: Die Geradheit ist mindestens so groß.' },
  'tol.warn.unseen.centres': { one: '{n} von {of} Schnitten ist über weniger als eine halbe Umdrehung erfasst und hat keinen Mittelpunkt: Die Achse biegt sich mindestens so weit.', other: '{n} von {of} Schnitten sind über weniger als eine halbe Umdrehung erfasst und haben keinen Mittelpunkt: Die Achse biegt sich mindestens so weit.' },
  'tol.detail.lines.face': '{long} längs der langen Seite des Flächenstücks · {short} längs der kurzen',
  'tol.detail.lines.wall': { one: 'Schlechteste von {n} Linie längs der Achse', other: 'Schlechteste von {n} Linien längs der Achse' },
  'tol.detail.centres': { one: 'Durch den Mittelpunkt von {n} Schnitt', other: 'Durch die Mittelpunkte von {n} Schnitten' },
  'tol.detail.runout.wall': { one: 'Schlechtester von {n} Schnitt, {at} längs der Bezugsachse von deren Mitte', other: 'Schlechtester von {n} Schnitten, {at} längs der Bezugsachse von deren Mitte' },
  'tol.detail.runout.face': { one: 'Schlechtester von {n} Ring, bei Ø {at}', other: 'Schlechtester von {n} Ringen, bei Ø {at}' },
  'tol.detail.runout.total': { one: '{n} Punkt zusammen · {worst} im schlechtesten einzelnen Schnitt', other: '{n} Punkte zusammen · {worst} im schlechtesten einzelnen Schnitt' },
  'tol.detail.position': 'Liegt bei {at} im System der Bezüge · höchstens {off} daneben',
  'tol.detail.position.part': 'Liegt bei {at} im Koordinatensystem des Teils · höchstens {off} daneben',
} satisfies Translation<typeof en>
