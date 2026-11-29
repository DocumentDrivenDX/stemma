// What the explorer's map views need beside the data (CONTRACT-005 J): the words
// that go with a map, and one branch of the whole argument map. The page bundles
// this file, so it imports types alone.
import type { ArgumentMap, MapLink, PlaceReason } from "./maps.ts";

export const ARGUMENT_LEGEND = "A link is marked unverified when its record is unreviewed or, for evidence, has no current support record that answers supported for each passage it offers; the reasons say which. Support is judged only for evidence offered as support, so a link recorded as contradicting, qualifying or giving context is always marked. A link with no mark is not shown to be right: a review mark records what a person said, and a support record what a model answered. Neither is proof, and the map does not judge whether the argument is sound.";
export const PLACES_LEGEND = "Each location is one source's statement, drawn apart from the others: where they differ, none is merged or preferred. A distance of uncertainty that is not stated is unstated, never nothing. No name is looked up to give a position. A location not marked restricted is public and is shown. A restricted one shows the broad area its author chose, or nothing; names, relations, other locations and prose can still give a site away. An unreviewed mark records only that nobody has recorded a review.";

export const PLACE_REASONS: Record<PlaceReason, string> = {
  restricted_not_shown: "Restricted: not shown",
  restricted_no_area: "Restricted: not shown, because no broad area is recorded",
  untraced: "untraced: no source or passage that can be shown is recorded as its evidence, so it is not drawn",
  no_geometry: "no position is recorded; a name is never looked up",
  no_location: "no location is recorded for this place",
  record_left_out: "its record cannot be read or breaks a record rule, so nothing of it is shown; `check` explains it",
};

/**
 * One claim and the premises that reach it through relations, however many steps
 * away (CONTRACT-005 J, "Scope"), taken from the map of the whole project: its
 * nodes and links, and no others. It gives the items and links that
 * `argumentMap` gives for the same branch, which a test compares.
 */
export function branchOf(whole: ArgumentMap, claim: string): Pick<ArgumentMap, "nodes" | "links"> {
  const kinds = new Map(whole.nodes.map((n) => [n.id, n.kind]));
  const into = new Map<string, MapLink[]>();
  const from = new Map<string, MapLink[]>();
  const put = (map: Map<string, MapLink[]>, key: string, link: MapLink) => {
    const held = map.get(key);
    if (held) held.push(link);
    else map.set(key, [link]);
  };
  for (const link of whole.links) {
    put(into, link.to, link);
    put(from, link.from, link);
  }
  const nodes = new Set<string>();
  const links = new Set<MapLink>();
  if (kinds.get(claim) !== "claim") return { nodes: [], links: [] };
  const claims = [claim];
  const relations: string[] = [];
  const reach = (id: string, queue: string[]) => {
    if (nodes.has(id)) return;
    nodes.add(id);
    queue.push(id);
  };
  nodes.add(claim);
  while (claims.length > 0 || relations.length > 0) {
    const relation = relations.pop();
    if (relation !== undefined) {
      // Its premises, claims and evidence alike, what undercuts it, and what it concludes on, which brought it.
      for (const link of into.get(relation) ?? []) {
        links.add(link);
        const kind = kinds.get(link.from);
        if (kind === "claim") reach(link.from, claims);
        else if (kind === "inference") reach(link.from, relations);
        else nodes.add(link.from);
      }
      continue;
    }
    const id = claims.pop()!;
    for (const link of into.get(id) ?? []) {
      if (kinds.get(link.from) === "inference") {
        links.add(link);
        reach(link.from, relations);
      } else if (link.stance !== undefined) {
        links.add(link);
        nodes.add(link.from);
      }
    }
  }
  // A relation concludes on one thing, which brought it.
  for (const id of nodes) {
    if (kinds.get(id) !== "inference") continue;
    for (const link of from.get(id) ?? []) if (nodes.has(link.to)) links.add(link);
  }
  const constructs = new Set<string>();
  for (const id of [...nodes]) {
    if (kinds.get(id) !== "claim") continue;
    for (const link of from.get(id) ?? []) {
      if (kinds.get(link.to) !== "construct") continue;
      links.add(link);
      constructs.add(link.to);
    }
  }
  for (const id of constructs) {
    nodes.add(id);
    for (const link of from.get(id) ?? []) if (constructs.has(link.to)) links.add(link);
  }
  return { nodes: whole.nodes.filter((n) => nodes.has(n.id)), links: whole.links.filter((l) => links.has(l)) };
}
