// The capture tools use the same queries as the gallery links.
function view(id:string,query:string,title:string,description:string){
  return {id,query,title,description}
}

export const featured=[
  view('galleon','scene=galleon&camera=deckside&sky=storm','Square-rigged ship deckside','Spray rises past the bow of a square-rigged ship in a crossing sea.'),
  view('galleon-sunset','scene=galleon&camera=follow&sky=sunset','Square-rigged ship at sunset','Low sunlight catches the sails and wake of a square-rigged ship.'),
  view('surf','scene=surf&camera=barrel','Inside the barrel','Look down a hollow wave as the lip curls overhead and whitewater gathers below.'),
  view('coast','scene=coast&camera=orbit','Breakwater Bay','A rolling bore spreads foam over the beach, then drains to reveal wet pebbles.'),
  view('dive','scene=dive&camera=orbit','Manta over the reef','A manta banks over coral and fish in sunlit water.'),
  view('split','scene=dive&camera=breach','At the waterline','See the trawler above the waterline and the reef below it.'),
  view('storm','scene=storm&camera=follow','Storm chase','Follow a boat through steep chop past a lighthouse and rocky islets.'),
  view('flume','scene=flume&camera=orbit','Impact flume','A surge strikes an orange cylinder and throws sheets and drops against the glass.'),
  view('race','scene=race&camera=low','Powerboat race','Planing powerboats round the buoys and cross each other’s wakes at sunset.'),
  view('sail','scene=sail&camera=follow','Sea trial','A sloop heels under white sails off a rocky coast.'),
  view('cascade','scene=cascade&camera=orbit','Basalt falls','A falling sheet tears into strands before striking a pool beneath the cliff.'),
  view('river','scene=river&camera=orbit','Amber rapids','Standing waves rise above submerged ledges and turn foam over between boulders.'),
  view('ford','scene=ford&camera=follow','Truck crossing','A truck drives through a shallow river and tosses spray from its tires.'),
  view('flood','scene=flood&camera=orbit','Market flood','A muddy surge pushes furniture and debris through an arched market street.'),
  view('night','scene=night&camera=follow&glow=1.4','Glowing night paddle','A kayak leaves bright blue swirls with each paddle stroke.'),
  view('port','scene=port&camera=orbit','Moonlit harbor','A launch moves between lamplit piers and moonlit reflections.'),
]

export const more=[
  view('ice','scene=ice&camera=orbit','Drift ice','Ice floes drift in front of a calving glacier.'),
  view('airlift','scene=airlift&camera=orbit','Helicopter rescue','A helicopter shines a light on the rescue line as rotor wash spreads across the sea.'),
  view('tank','scene=tank&camera=orbit','Dam break','A wall of water collapses and lifts a red ball in a glass tank. High quality can spill water over the rim.'),
  view('beacon','scene=beacon&camera=orbit','Lighthouse strike','A breaking wave throws spray up around the base of a lighthouse.'),
  view('ballast','scene=ballast&camera=orbit','Ballast tank','Water sloshes past internal baffles as a glass-sided tank rolls.'),
  view('cargo','scene=cargo&camera=low','Spilled cargo','Crates, barrels and a damaged container drift through low waves.'),
  view('tide','scene=tide&camera=orbit','Black arch','Waves run through a stone arch onto a beach lit by low sun.'),
  view('offshore','scene=offshore&camera=low&sky=sunset&waveShadows=on','Open sea at sunset','Low sun reflects across open swells and patches of whitewater.'),
  view('reef','scene=reef&camera=orbit','Azure passage','A motorboat leaves a wake between islands above a shallow reef.'),
  view('sunset','scene=sunset&camera=orbit','Last Light','A boat circles wooded islands in a bay at sunset.'),
  view('rescue','scene=rescue&camera=orbit','Rescue run','A red cutter pitches over dark swells, sheds bow spray and drains water down its hull.'),
  view('passage','scene=passage&camera=orbit','Outer passage','A red workboat crosses a rough sea beneath a break in the clouds.'),
  view('bath','scene=bath&camera=jets&jets=1','The cistern','Stone spouts feed a rippling pool above a tiled mosaic.'),
  view('flats','scene=flats&camera=orbit','The turning tide','A small boat sits in tidal shallows as the water moves over sandbars.'),
]

export const explore=[
  view('coast','scene=coast&mode=explore','Walk the beach','Walk along the beach and watch the waves run across the sand.'),
  view('rescue','scene=rescue&mode=explore','Drive the cutter','Steer a rescue cutter over open swells.'),
  view('race','scene=race&mode=explore','Race at sunset','Drive a powerboat around a course marked by buoys.'),
  view('sail','scene=sail&mode=explore','Sail the sloop','Take the helm and sail along the coast.'),
  view('night','scene=night&mode=explore','Paddle the kayak','Paddle across a moonlit bay and leave a glowing wake.'),
]
