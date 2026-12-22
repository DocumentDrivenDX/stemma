// Word's list numbering (word/numbering.xml), read only as far as the Stemma
// copy needs: whether a numbered paragraph is bulleted or numbered, and which
// number it has. Where the file does not say, nothing is assumed, and the
// paragraph stays an ordinary one.
import type { ListPlace } from "./document.ts";
import { childElements, childNamed, type XmlElement } from "./word-xml.ts";

interface Level {
  start: number;
  format: string;
  text: string;
  /** The paragraph style that stands at this level. */
  style?: string;
  /** `w:lvlRestart`: which higher level starts this one again; 0 is none. */
  restart?: number;
}

interface Instance {
  abstract: string;
  levels: Map<number, Level>;
  starts: Map<number, number>;
}

const value = (
  element: XmlElement | undefined,
  name: string,
): string | undefined => childNamed(element, name)?.attrs["w:val"];
const whole = (text: string | undefined): number | undefined =>
  text !== undefined && /^\d{1,9}$/.test(text) ? Number(text) : undefined;

const levels = (parent: XmlElement): Map<number, Level> =>
  new Map(
    childElements(parent)
      .filter((e) => e.name === "w:lvl")
      .map((e) => {
        const style = value(e, "w:pStyle");
        const restart = whole(value(e, "w:lvlRestart"));
        return [
          Number(e.attrs["w:ilvl"] ?? 0),
          {
            start: whole(value(e, "w:start")) ?? 0,
            format: value(e, "w:numFmt") ?? "decimal",
            text: value(e, "w:lvlText") ?? "",
            ...(style !== undefined ? { style } : {}),
            ...(restart !== undefined ? { restart } : {}),
          },
        ];
      }),
  );

/** Counts the numbered paragraphs of a file in the order it is given them. */
export class Numbering {
  private readonly instances = new Map<string, Instance>();
  /** The last number given at each level of each abstract list. */
  private readonly counts = new Map<string, (number | undefined)[]>();
  private readonly started = new Set<string>();

  constructor(root?: XmlElement) {
    if (!root) return;
    const abstracts = new Map(
      childElements(root)
        .filter((e) => e.name === "w:abstractNum")
        .map((e) => [e.attrs["w:abstractNumId"] ?? "", e]),
    );
    for (const num of childElements(root).filter((e) => e.name === "w:num")) {
      let abstract = value(num, "w:abstractNumId");
      let found = abstract === undefined ? undefined : abstracts.get(abstract);
      // A list may take its levels from the list of a numbering style.
      const linked = value(found, "w:numStyleLink");
      if (linked !== undefined) {
        const target = [...abstracts].find(
          ([, e]) => value(e, "w:styleLink") === linked,
        );
        if (target) [abstract, found] = target;
      }
      if (abstract === undefined || !found) continue;
      const own = levels(found);
      const starts = new Map<number, number>();
      for (const override of childElements(num).filter(
        (e) => e.name === "w:lvlOverride",
      )) {
        const level = Number(override.attrs["w:ilvl"] ?? 0);
        const replaced = levels(override).values().next().value;
        if (replaced) own.set(level, replaced);
        const start = whole(value(override, "w:startOverride"));
        if (start !== undefined) starts.set(level, start);
      }
      this.instances.set(num.attrs["w:numId"] ?? "", {
        abstract,
        levels: own,
        starts,
      });
    }
  }

  /** The level a paragraph style stands at in a list that does not say it otherwise. */
  private levelOf(instance: Instance, style: string | undefined): number {
    return (
      [...instance.levels].find(
        ([, l]) => style !== undefined && l.style === style,
      )?.[0] ?? 0
    );
  }

  /**
   * Counts one numbered paragraph and says where it stands. Nothing when the
   * file defines no such list or level, or gives it no mark.
   */
  next(
    id: string,
    level: number | undefined,
    style: string | undefined,
  ): ListPlace | undefined {
    const instance = this.instances.get(id);
    if (!instance) return undefined;
    const at = level ?? this.levelOf(instance, style);
    const found = instance.levels.get(at);
    if (!found || at < 0 || at > 8) return undefined;
    const counts = this.counts.get(instance.abstract) ?? [];
    this.counts.set(instance.abstract, counts);
    const restarted = instance.starts.get(at);
    if (restarted !== undefined && !this.started.has(`${id} ${at}`)) {
      this.started.add(`${id} ${at}`);
      counts[at] = restarted;
    } else
      counts[at] = counts[at] === undefined ? found.start : counts[at]! + 1;
    for (let deeper = at + 1; deeper < 9; deeper++) {
      const restart = instance.levels.get(deeper)?.restart;
      if (restart !== 0 && (restart === undefined || at < restart))
        counts[deeper] = undefined;
    }
    if (found.format === "none") return undefined;
    const place = { list: instance.abstract, level: at };
    if (found.format === "bullet") return { ...place, ordered: false };
    if (found.text === "") return undefined;
    const delimiter = found.text.endsWith(")")
      ? (")" as const)
      : ("." as const);
    const plain =
      found.format === "decimal" &&
      (found.text === `%${at + 1}.` || found.text === `%${at + 1})`);
    return {
      ...place,
      ordered: true,
      number: counts[at]!,
      delimiter,
      ...(plain ? {} : { label: `${found.format} "${found.text}"` }),
    };
  }
}
