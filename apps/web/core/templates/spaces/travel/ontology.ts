import type { GeoPoint } from '~/core/io/geodb';
import {
  TRAVEL_CITY_SPACE_IDS,
  TRAVEL_GLOBAL_AIRLINES_SPACE_ID,
  TRAVEL_SPACE_ID,
  TRAVEL_WORLD_DESTINATIONS_SPACE_ID,
} from '~/core/templates/space-ids';

/**
 * Canonical GeoDB Space, Type, and Property IDs for the Travel space experience.
 *
 * Kept strictly inside `core/templates/spaces/travel/` so non-Travel routes never import
 * Travel ontology tables or city metadata.
 */

export const TRAVEL_SPACES = {
  ROOT: TRAVEL_SPACE_ID,
  WORLD_DESTINATIONS: TRAVEL_WORLD_DESTINATIONS_SPACE_ID,
  GLOBAL_AIRLINES: TRAVEL_GLOBAL_AIRLINES_SPACE_ID,
  OPENSTREETMAP: '1737092bfbd64068acf5685150713bf1',
  CITIES_HUB: '115b9f3287f942caa54e8a8de53c4cfd',
  WORLD_CITIES_GEONAMES: 'c5be697c17c74815bac5024fd7fc4076',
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
    spaceId: TRAVEL_CITY_SPACE_IDS.paris,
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
    spaceId: TRAVEL_CITY_SPACE_IDS.tokyo,
    name: 'Tokyo',
    country: 'Japan',
    tagline: 'Temples, Ginza omakase, kissaten coffeehouses, ryokans, and neon neighborhoods.',
    bestTimeToVisit: 'Mar–May, Oct–Nov',
    coordinates: { lat: 35.6762, lon: 139.6503 },
    imageUrl: proxiedCommonsImage('Skyscrapers_of_Shinjuku_2009_January.jpg'),
  },
  {
    slug: 'new-york-city',
    spaceId: TRAVEL_CITY_SPACE_IDS['new-york-city'],
    name: 'New York City',
    country: 'United States',
    tagline: 'Five boroughs of world-class dining, cultural institutions, and skyline landmarks.',
    bestTimeToVisit: 'Apr–Jun, Sep–Nov',
    coordinates: { lat: 40.7128, lon: -74.006 },
    imageUrl: proxiedCommonsImage('Lower_Manhattan_skyline_-_June_2017.jpg'),
  },
  {
    slug: 'rome',
    spaceId: TRAVEL_CITY_SPACE_IDS.rome,
    name: 'Rome',
    country: 'Italy',
    tagline: 'Ancient ruins, sun-warmed piazzas, classic trattorias, and espresso bars.',
    bestTimeToVisit: 'Apr–Jun, Sep–Oct',
    coordinates: { lat: 41.9028, lon: 12.4964 },
    imageUrl: proxiedCommonsImage('Colosseo_2020.jpg'),
  },
  {
    slug: 'london',
    spaceId: TRAVEL_CITY_SPACE_IDS.london,
    name: 'London',
    country: 'United Kingdom',
    tagline: 'Royal parks, free national museums, historic pubs, and cosmopolitan dining.',
    bestTimeToVisit: 'May–Sep',
    coordinates: { lat: 51.5074, lon: -0.1278 },
    imageUrl: proxiedCommonsImage('Palace_of_Westminster_from_the_dome_on_Methodist_Central_Hall.jpg'),
  },
  {
    slug: 'kyoto',
    spaceId: TRAVEL_CITY_SPACE_IDS.kyoto,
    name: 'Kyoto',
    country: 'Japan',
    tagline: 'Bamboo groves, serene shrines, traditional kaiseki, and teahouse lanes.',
    bestTimeToVisit: 'Mar–May, Oct–Nov',
    coordinates: { lat: 35.0116, lon: 135.7681 },
    imageUrl: proxiedCommonsImage('Golden_Pavilion_Kinkaku-ji_water_mirror_2024.jpg'),
  },
  {
    slug: 'san-francisco',
    spaceId: TRAVEL_CITY_SPACE_IDS['san-francisco'],
    name: 'San Francisco',
    country: 'United States',
    tagline: 'Bayfront vistas, California cuisine, third-wave coffee, and hillside neighborhoods.',
    bestTimeToVisit: 'Sep–Nov, Apr–Jun',
    coordinates: { lat: 37.7749, lon: -122.4194 },
    imageUrl: proxiedCommonsImage('GoldenGateBridge-001.jpg'),
  },
  {
    slug: 'mexico-city',
    spaceId: TRAVEL_CITY_SPACE_IDS['mexico-city'],
    name: 'Mexico City',
    country: 'Mexico',
    tagline: 'Tree-lined avenues, celebrated gastronomy, modernist art, and mezcalerias.',
    bestTimeToVisit: 'Mar–May, Oct–Nov',
    coordinates: { lat: 19.4326, lon: -99.1332 },
    imageUrl: proxiedCommonsImage('Palacio_de_Bellas_Artes_CDMX.jpg'),
  },
  {
    slug: 'barcelona',
    spaceId: TRAVEL_CITY_SPACE_IDS.barcelona,
    name: 'Barcelona',
    country: 'Spain',
    tagline: 'Gaudí architecture, Gothic Quarter alleys, sunlit beaches, and Catalan tapas.',
    bestTimeToVisit: 'May–Jun, Sep–Oct',
    coordinates: { lat: 41.3874, lon: 2.1686 },
    imageUrl: proxiedCommonsImage('Evening_light_over_Barcelona.jpg'),
  },
  {
    slug: 'lisbon',
    spaceId: TRAVEL_CITY_SPACE_IDS.lisbon,
    name: 'Lisbon',
    country: 'Portugal',
    tagline: 'Hillside miradouros, azulejo-tiled facades, vintage trams, and Atlantic seafood.',
    bestTimeToVisit: 'Apr–Jun, Sep–Oct',
    coordinates: { lat: 38.7223, lon: -9.1393 },
    imageUrl: proxiedCommonsImage('Lisbon_(36831596786)_(cropped).jpg'),
  },
  {
    slug: 'istanbul',
    spaceId: TRAVEL_CITY_SPACE_IDS.istanbul,
    name: 'Istanbul',
    country: 'Turkey',
    tagline: 'Imperial mosques, Bosphorus ferries, historic bazaars, and meyhane dining.',
    bestTimeToVisit: 'Apr–May, Sep–Oct',
    coordinates: { lat: 41.0082, lon: 28.9784 },
    imageUrl: proxiedCommonsImage('Historical_peninsula_and_modern_skyline_of_Istanbul.jpg'),
  },
  {
    slug: 'amsterdam',
    spaceId: TRAVEL_CITY_SPACE_IDS.amsterdam,
    name: 'Amsterdam',
    country: 'Netherlands',
    tagline: 'Ring canals, Dutch Golden Age museums, bicycle boulevards, and brown cafes.',
    bestTimeToVisit: 'Apr–Jun, Sep',
    coordinates: { lat: 52.3676, lon: 4.9041 },
    imageUrl: proxiedCommonsImage('Imagen_de_los_canales_concéntricos_en_Ámsterdam.png'),
  },
  {
    slug: 'bangkok',
    spaceId: TRAVEL_CITY_SPACE_IDS.bangkok,
    name: 'Bangkok',
    country: 'Thailand',
    tagline: 'Gilded temples, Chao Phraya river life, night markets, and celebrated street food.',
    bestTimeToVisit: 'Nov–Feb',
    coordinates: { lat: 13.7563, lon: 100.5018 },
    imageUrl: proxiedCommonsImage('4Y1A1159_Bangkok_(33536795515).jpg'),
  },
  {
    slug: 'seoul',
    spaceId: TRAVEL_CITY_SPACE_IDS.seoul,
    name: 'Seoul',
    country: 'South Korea',
    tagline: 'Joseon palaces, Bukchon hanok villages, design districts, and late-night barbecue.',
    bestTimeToVisit: 'Apr–May, Sep–Nov',
    coordinates: { lat: 37.5665, lon: 126.978 },
    imageUrl: proxiedCommonsImage('중화전의_낮.jpg'),
  },
  {
    slug: 'singapore',
    spaceId: TRAVEL_CITY_SPACE_IDS.singapore,
    name: 'Singapore',
    country: 'Singapore',
    tagline: 'Botanical conservatories, Marina Bay skyline, heritage shophouses, and hawker centers.',
    bestTimeToVisit: 'Feb–Apr, Jul–Sep',
    coordinates: { lat: 1.3521, lon: 103.8198 },
    imageUrl: proxiedCommonsImage('Marina_Bay_Sands_(I).jpg'),
  },
  {
    slug: 'dubai',
    spaceId: TRAVEL_CITY_SPACE_IDS.dubai,
    name: 'Dubai',
    country: 'United Arab Emirates',
    tagline: 'Futuristic architecture, desert dunes, Al Fahidi heritage lanes, and global dining.',
    bestTimeToVisit: 'Nov–Mar',
    coordinates: { lat: 25.2048, lon: 55.2708 },
    imageUrl: proxiedCommonsImage('Dubai_skyscrapers_at_night_2011.jpg'),
  },
  {
    slug: 'sydney',
    spaceId: TRAVEL_CITY_SPACE_IDS.sydney,
    name: 'Sydney',
    country: 'Australia',
    tagline: 'Harbour sails, coastal clifftop walks, surf beaches, and waterside dining.',
    bestTimeToVisit: 'Sep–Nov, Mar–May',
    coordinates: { lat: -33.8688, lon: 151.2093 },
    imageUrl: proxiedCommonsImage('Sydney_Opera_House_and_Harbour_Bridge_Dusk_(2)_2019-06-21.jpg'),
  },
  {
    slug: 'florence',
    spaceId: TRAVEL_CITY_SPACE_IDS.florence,
    name: 'Florence',
    country: 'Italy',
    tagline: 'Renaissance masterpieces, Brunelleschi’s dome, Oltrarno workshops, and Tuscan wine.',
    bestTimeToVisit: 'Apr–Jun, Sep–Oct',
    coordinates: { lat: 43.7696, lon: 11.2558 },
    imageUrl: proxiedCommonsImage('Firenze_-_Piazzale_Michelangelo,_Firenze,_Italy_-_April_6,_2015_02.jpg'),
  },
  {
    slug: 'prague',
    spaceId: TRAVEL_CITY_SPACE_IDS.prague,
    name: 'Prague',
    country: 'Czechia',
    tagline: 'Gothic spires, Charles Bridge at dawn, baroque halls, and historic beer gardens.',
    bestTimeToVisit: 'Apr–Jun, Sep–Oct',
    coordinates: { lat: 50.0755, lon: 14.4378 },
    imageUrl: proxiedCommonsImage('Prague_(6365119737).jpg'),
  },
  {
    slug: 'athens',
    spaceId: TRAVEL_CITY_SPACE_IDS.athens,
    name: 'Athens',
    country: 'Greece',
    tagline: 'Acropolis sanctuaries, Plaka stairways, ancient agoras, and rooftop tavernas.',
    bestTimeToVisit: 'Apr–Jun, Sep–Oct',
    coordinates: { lat: 37.9838, lon: 23.7275 },
    imageUrl: proxiedCommonsImage('Athens_Acropolis_at_Daybreak.jpg'),
  },
  {
    slug: 'madrid',
    spaceId: TRAVEL_CITY_SPACE_IDS.madrid,
    name: 'Madrid',
    country: 'Spain',
    tagline: 'Golden Triangle art museums, Retiro park, sunlit plazas, and lively vermuterias.',
    bestTimeToVisit: 'Apr–Jun, Sep–Nov',
    coordinates: { lat: 40.4168, lon: -3.7038 },
    imageUrl: proxiedCommonsImage('Madrid_-_Sky_Bar_360º_(Hotel_Riu_Plaza_España),_vistas_19.jpg'),
  },
  {
    slug: 'berlin',
    spaceId: TRAVEL_CITY_SPACE_IDS.berlin,
    name: 'Berlin',
    country: 'Germany',
    tagline: 'Museum Island, contemporary galleries, leafy canals, and boundary-pushing nightlife.',
    bestTimeToVisit: 'May–Sep',
    coordinates: { lat: 52.52, lon: 13.405 },
    imageUrl: proxiedCommonsImage('Museumsinsel_Berlin_Juli_2021_1_(cropped)_b.jpg'),
  },
  {
    slug: 'vienna',
    spaceId: TRAVEL_CITY_SPACE_IDS.vienna,
    name: 'Vienna',
    country: 'Austria',
    tagline: 'Imperial palaces, concert halls, Secessionist art, and grand coffeehouse culture.',
    bestTimeToVisit: 'Apr–Jun, Sep–Oct',
    coordinates: { lat: 48.2082, lon: 16.3738 },
    imageUrl: proxiedCommonsImage('Palais_Schwarzenberg_Wien_Sept_2020_1.jpg'),
  },
  {
    slug: 'venice',
    spaceId: TRAVEL_CITY_SPACE_IDS.venice,
    name: 'Venice',
    country: 'Italy',
    tagline: 'Lagoon waterways, palazzo galleries, quiet sestieri, and cicchetti bacari.',
    bestTimeToVisit: 'Apr–Jun, Sep–Nov',
    coordinates: { lat: 45.4408, lon: 12.3155 },
    imageUrl: proxiedCommonsImage('Venezia_aerial_view.jpg'),
  },
  {
    slug: 'dublin',
    spaceId: TRAVEL_CITY_SPACE_IDS.dublin,
    name: 'Dublin',
    country: 'Ireland',
    tagline: 'Georgian squares, literary heritage, Trinity libraries, and warm neighborhood pubs.',
    bestTimeToVisit: 'May–Sep',
    coordinates: { lat: 53.3498, lon: -6.2603 },
    imageUrl: proxiedCommonsImage('Dublin_-_aerial_-_2025-07-07_01.jpg'),
  },
  {
    slug: 'edinburgh',
    spaceId: TRAVEL_CITY_SPACE_IDS.edinburgh,
    name: 'Edinburgh',
    country: 'United Kingdom',
    tagline: 'Volcanic crags, medieval Old Town closes, festival stages, and whisky bars.',
    bestTimeToVisit: 'May–Sep',
    coordinates: { lat: 55.9533, lon: -3.1883 },
    imageUrl: proxiedCommonsImage('Skyline_of_Edinburgh.jpg'),
  },
  {
    slug: 'chicago',
    spaceId: TRAVEL_CITY_SPACE_IDS.chicago,
    name: 'Chicago',
    country: 'United States',
    tagline: 'Landmark skyscrapers, Lake Michigan trails, world-class museums, and bold dining.',
    bestTimeToVisit: 'May–Oct',
    coordinates: { lat: 41.8781, lon: -87.6298 },
    imageUrl: proxiedCommonsImage('Chicago_River_ferry_b.jpg'),
  },
  {
    slug: 'los-angeles',
    spaceId: TRAVEL_CITY_SPACE_IDS['los-angeles'],
    name: 'Los Angeles',
    country: 'United States',
    tagline: 'Pacific beaches, canyon hikes, modernist architecture, and diverse food neighborhoods.',
    bestTimeToVisit: 'Mar–May, Sep–Nov',
    coordinates: { lat: 34.0522, lon: -118.2437 },
    imageUrl: proxiedCommonsImage('Hollywood_sign_(8485145044).jpg'),
  },
  {
    slug: 'miami',
    spaceId: TRAVEL_CITY_SPACE_IDS.miami,
    name: 'Miami',
    country: 'United States',
    tagline: 'Art Deco boulevards, turquoise bays, Wynwood murals, and Latin-Caribbean flavors.',
    bestTimeToVisit: 'Nov–Apr',
    coordinates: { lat: 25.7617, lon: -80.1918 },
    imageUrl: proxiedCommonsImage('Little_Havana,_Miami,_Florida_2021_-_Welcome.jpg'),
  },
  {
    slug: 'montreal',
    spaceId: TRAVEL_CITY_SPACE_IDS.montreal,
    name: 'Montreal',
    country: 'Canada',
    tagline: 'Cobblestone Old Port, Mount Royal views, summer festivals, and Québécois bistros.',
    bestTimeToVisit: 'May–Oct',
    coordinates: { lat: 45.5017, lon: -73.5673 },
    imageUrl: proxiedCommonsImage('Montreal,_Quebec_skyline.jpg'),
  },
  {
    slug: 'hong-kong',
    spaceId: TRAVEL_CITY_SPACE_IDS['hong-kong'],
    name: 'Hong Kong',
    country: 'Hong Kong',
    tagline: 'Victoria Harbour skyline, mountain trails, Star Ferry crossings, and dim sum tea houses.',
    bestTimeToVisit: 'Oct–Dec, Mar–Apr',
    coordinates: { lat: 22.3193, lon: 114.1694 },
    imageUrl: proxiedCommonsImage('Hong_Kong_Island_Skyline_201108.jpg'),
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
