// Whichever map the address names, from the data both pages hold.
import type { MapsData } from "../../graph/src/maps.ts";
import { ArgumentView } from "./Maps.tsx";
import { PlacesView } from "./PlacesMap.tsx";
import type { MapRoute } from "./route.ts";

export const MapView = ({ data, route }: { data: MapsData; route: MapRoute }) => (route.map === "argument"
  ? <ArgumentView key="argument" data={data} route={route} />
  : <PlacesView key="places" places={data.places} route={route} />);
