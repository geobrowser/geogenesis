import type { GeoPoint } from '~/core/io/geodb';

/**
 * Canonical GeoDB Space, Type, and Property IDs for the Travel space experience.
 *
 * Kept strictly inside `core/templates/spaces/travel/` so non-Travel routes never import
 * Travel ontology tables or city metadata.
 */

export const TRAVEL_SPACES = {
  ROOT: '50c40aa5b7284f6ebcc3c643deaa30f2',
  WORLD_DESTINATIONS: '175df800eba94814a18942ac6cfa95bb',
  GLOBAL_AIRLINES: 'b7f60ca9e8eb4bf6b1f3dd1b7057eac3',
  OPENSTREETMAP: '1737092bfbd64068acf5685150713bf1',
  CITIES_HUB: '115b9f3287f942caa54e8a8de53c4cfd',
} as const;

export const TRAVEL_TYPES = {
  DESTINATION: 'b5250bbb4a0e4e64adec68a71b29fb32',
  TRAVEL_REGION: '586206b404424a0cb1721f58deba3edd',
  ATTRACTION: '3e2aa93bd24f4ae0a045a76330be2b91',
  MUSEUM: 'aa4dc73aaee541ecbe9f4dbdfb5cfb87',
  NATIONAL_PARK: '14369357823643a191aee7952ac49e56',
  RESTAURANT: 'a47ac08772a546bc90fbe4711612b062',
  CAFE: 'c0fe424a76924c8eb5b20136641ee606',
  HOTEL: '20b978102c2a4571b62fe8c4624f04ba',
  BAR: 'b76e23fdbcc64d90b7fd80084365571c',
  TRAVEL_GUIDE: 'c5866a9bcfe44b109f2482b4f2f2ea2b',
  NEIGHBORHOOD: 'fb461cfbba13463aaf76331c746b35b3',
  CITY: 'd81d803c5e014a0ea7db9e4967b096d7',
  COUNTRY: '494fbe5a1d644ef995310ba2b606d566',
  AIRPORT: '99a0732f618b48a2b7545245f33e6edf',
  AIRLINE: '7be747c5a06042f3b6bdc7a8ba4b2e74',
  TRANSIT_HUB: 'bc8b110f096d4a9b923aa5c1fb68c838',
  FLIGHT_ROUTE: '0223e4645d7b4f118d4886d95c4d8477',
} as const;

export const TRAVEL_PROPERTIES = {
  TYPES: '8f151ba4de204e3c9cb499ddf96f48f1',
  NAME: 'a126ca530c8e48d5b88882c734c38935',
  DESCRIPTION: '9b1f76ff9711404c861e59dc3fa7d037',
  IMAGE: '3014f454aedc410aa116f29fa6da6eeb',
  COORDINATES: '7b072acea8834991b9d1c5de742b0473',
  COUNTRY: '690570af2c4c4fc39cc06eb1439cc907',
  LOCATED_IN: '424a695b97af4f65a603080efab4be90',
  WIKIPEDIA_PAGEVIEWS: 'b42138d068d74bd7ad166f3a0b728076',
  WIKIPEDIA: '227813a27da54b0b8f496f7ee283e29c',
  WIKIDATA_ID: 'a6481869674e4fa6ae5b0fc4574ca90c',
  COLLECTION_ITEM: '39398229771d4e66b3a3a830b58d5410',
  NEAREST_AIRPORT: '43f5cd90778344188df42de323ecf981',
  BEST_TIME_TO_VISIT: '987e92f26c2943e4ae4e4de3d63714b5',
  TRIP_DURATION_DAYS: '99daf68fd0f446e8983c9359a614175a',
  ANNUAL_VISITORS: 'bc924ca5a7994677b15f6e2db7545bc2',
  IS_UNESCO_SITE: 'b138864de6844ef190b8f5956cc0fe2a',
  OPENING_HOURS: '05920ed7b9874280b23d8dd89dc43b7f',
  ADMISSION_FEE: 'cbe7de4fd0fe411da7ea4408957634c7',
  BOOKING_URL: '9de94102e6554493a835bd33e1abf14d',
  CUISINE: 'f0d791558955488daef286a4d27b9895',
  PRICE_TIER: '6d3f2c3febd443009fbb2e77b5024078',
  MICHELIN_STARS: '376b8dbb160146aba5e9e59e73c393c1',
  STAR_RATING: '129ddcfed2bd44a3952eaecea20d4b48',
  NEIGHBORHOOD: 'db4881bc6be344a587eae2f24fe942b7',
  AIRLINE_IATA: 'f29a48c4adb449118a8b17308fa6d4fa',
  AIRLINE_ICAO: '90c70784fefc478680a3d38273819865',
  HUB_AIRPORT: 'b73d3510aeb14cf4952a6c8050134509',
  ORIGIN_AIRPORT: 'a17f70e5e4bb4410a04004b4a7a93a67',
  DESTINATION_AIRPORT: '8d8734be9f44483582df99a2db7a0d2f',
  VISA_REQUIREMENT: 'f507d7ebc2b5410b8e0fcf7b96e6e875',
  VISA_FREE_DAYS: '529bc3ffed0c416f9003634ecc196b4b',
} as const;

/** Bridged legacy OSM & Paris type UUIDs mapped alongside canonical Ontology type UUIDs. */
export const TRAVEL_TYPE_ALIASES = {
  ATTRACTION: [TRAVEL_TYPES.ATTRACTION, 'c90eefb0c16e49fca4ac425ef0308b4e'],
  MUSEUM: [TRAVEL_TYPES.MUSEUM, '655505f52b824fc1811b05942ac36a1f'],
  NATIONAL_PARK: [TRAVEL_TYPES.NATIONAL_PARK],
  RESTAURANT: [TRAVEL_TYPES.RESTAURANT, '2e85b0b92ffe438cab84d6cb67d6220e', 'bd2fb818a97e4e3d86901e8708fecf58'],
  CAFE: [TRAVEL_TYPES.CAFE, '60ebe02ba0c741fb9f97c3fe5a809f93'],
  HOTEL: [TRAVEL_TYPES.HOTEL, 'e53a4883ddfe4971acadde47a34e8b5f'],
  BAR: [TRAVEL_TYPES.BAR, '64958429fa29483297f17d446328b2a7', 'd6906d9ef0a34499bab1603ebcee76f1'],
  TRAVEL_GUIDE: [TRAVEL_TYPES.TRAVEL_GUIDE, '7b5d72716f6d4d878d1ced21710a0fa5'],
  NEIGHBORHOOD: [TRAVEL_TYPES.NEIGHBORHOOD, 'fb905b881ec14be3af675609fbe8aa66'],
} as const;

export type TravelVenueKind = 'restaurant' | 'hotel' | 'cafe' | 'bar';

export interface FlagshipCitySpec {
  readonly slug: string;
  readonly spaceId: string;
  readonly name: string;
  readonly country: string;
  readonly tagline: string;
  readonly bestTimeToVisit: string;
  readonly coordinates: GeoPoint;
  readonly imageUrl: string;
  /** Optional space-specific legacy bridged type IDs (e.g. Paris). */
  readonly typeOverrides?: Partial<Record<TravelVenueKind | 'guide' | 'museum', string>>;
}

function proxiedCommonsImage(filename: string, width = 640): string {
  const upstream = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(filename)}?width=${width}`;
  return `/api/geodb/image?url=${encodeURIComponent(upstream)}`;
}

export const FLAGSHIP_CITY_SPACES: readonly FlagshipCitySpec[] = [
  {
    slug: 'paris',
    spaceId: '61559f89ee4447c3ad1dda9799fb57e1',
    name: 'Paris',
    country: 'France',
    tagline: 'Iconic landmarks, Michelin & bistro dining, historic cafes, and arrondissements.',
    bestTimeToVisit: 'Apr–Jun, Sep–Oct',
    coordinates: { lat: 48.8566, lon: 2.3522 },
    imageUrl: proxiedCommonsImage('Tour_Eiffel_Wikimedia_Commons.jpg'),
    typeOverrides: {
      restaurant: 'bd2fb818a97e4e3d86901e8708fecf58',
      bar: 'd6906d9ef0a34499bab1603ebcee76f1',
      guide: '7b5d72716f6d4d878d1ced21710a0fa5',
      museum: '655505f52b824fc1811b05942ac36a1f',
    },
  },
  {
    slug: 'tokyo',
    spaceId: '434068c434ab44bc95f226612e2b829d',
    name: 'Tokyo',
    country: 'Japan',
    tagline: 'Temples, Ginza omakase, kissaten coffeehouses, ryokans, and neon neighborhoods.',
    bestTimeToVisit: 'Mar–May, Oct–Nov',
    coordinates: { lat: 35.6762, lon: 139.6503 },
    imageUrl: proxiedCommonsImage('Skyscrapers_of_Shinjuku_2009_January.jpg'),
  },
  {
    slug: 'new-york-city',
    spaceId: '395e1c38cdda48248c313e833c3c708d',
    name: 'New York City',
    country: 'United States',
    tagline: 'Five boroughs of world-class dining, cultural institutions, and skyline landmarks.',
    bestTimeToVisit: 'Apr–Jun, Sep–Nov',
    coordinates: { lat: 40.7128, lon: -74.006 },
    imageUrl: proxiedCommonsImage('Lower_Manhattan_skyline_-_June_2017.jpg'),
  },
  {
    slug: 'rome',
    spaceId: '6f73718f9c634ad59f58ad82538ec211',
    name: 'Rome',
    country: 'Italy',
    tagline: 'Ancient ruins, sun-warmed piazzas, classic trattorias, and espresso bars.',
    bestTimeToVisit: 'Apr–Jun, Sep–Oct',
    coordinates: { lat: 41.9028, lon: 12.4964 },
    imageUrl: proxiedCommonsImage('Colosseo_2020.jpg'),
  },
  {
    slug: 'london',
    spaceId: 'ad51e2c83d1a43b4aef43614916647a5',
    name: 'London',
    country: 'United Kingdom',
    tagline: 'Royal parks, free national museums, historic pubs, and cosmopolitan dining.',
    bestTimeToVisit: 'May–Sep',
    coordinates: { lat: 51.5074, lon: -0.1278 },
    imageUrl: proxiedCommonsImage('Palace_of_Westminster_from_the_dome_on_Methodist_Central_Hall.jpg'),
  },
  {
    slug: 'kyoto',
    spaceId: '9db6ccecf6274761ba1e97aa41d35794',
    name: 'Kyoto',
    country: 'Japan',
    tagline: 'Bamboo groves, serene shrines, traditional kaiseki, and teahouse lanes.',
    bestTimeToVisit: 'Mar–May, Oct–Nov',
    coordinates: { lat: 35.0116, lon: 135.7681 },
    imageUrl: proxiedCommonsImage('Golden_Pavilion_Kinkaku-ji_water_mirror_2024.jpg'),
  },
  {
    slug: 'san-francisco',
    spaceId: 'cd61f0ec783345aaa85603d394c8da30',
    name: 'San Francisco',
    country: 'United States',
    tagline: 'Bayfront vistas, California cuisine, third-wave coffee, and hillside neighborhoods.',
    bestTimeToVisit: 'Sep–Nov, Apr–Jun',
    coordinates: { lat: 37.7749, lon: -122.4194 },
    imageUrl: proxiedCommonsImage('GoldenGateBridge-001.jpg'),
  },
  {
    slug: 'mexico-city',
    spaceId: '33f3e36db67a49439fe68e2379d76378',
    name: 'Mexico City',
    country: 'Mexico',
    tagline: 'Tree-lined avenues, celebrated gastronomy, modernist art, and mezcalerias.',
    bestTimeToVisit: 'Mar–May, Oct–Nov',
    coordinates: { lat: 19.4326, lon: -99.1332 },
    imageUrl: proxiedCommonsImage('Palacio_de_Bellas_Artes_CDMX.jpg'),
  },
] as const;

export function getVenueTypeIdForCity(city: FlagshipCitySpec, kind: TravelVenueKind): string {
  const override = city.typeOverrides?.[kind];
  if (override) return override;
  switch (kind) {
    case 'restaurant':
      return TRAVEL_TYPES.RESTAURANT;
    case 'hotel':
      return TRAVEL_TYPES.HOTEL;
    case 'cafe':
      return TRAVEL_TYPES.CAFE;
    case 'bar':
      return TRAVEL_TYPES.BAR;
  }
}
