type StudyControls={jets?:boolean,rain?:boolean,wake?:boolean,flow?:boolean,sky?:boolean,phase?:boolean}
function study<T extends string>(id:T,name:string,follow:string,controls:StudyControls={}){
  return {id,name,follow,controls}
}

export const studies = [
  study('reef','Azure passage','Chase',{wake:true}),
  study('storm','Northern swell','Chase',{wake:true,rain:true}),
  study('sunset','Last light','Chase',{wake:true}),
  study('surf','Point break','Alongshore',{phase:true}),
  study('cascade','Basalt falls','Flyby',{flow:true}),
  study('river','Amber rapids','Upriver',{flow:true}),
  study('offshore','Open Atlantic','Drift',{sky:true}),
  study('rescue','Rescue run','Chase',{sky:true,wake:true}),
  study('dive','Below the reef','Dive'),
  study('bath','The cistern','Gallery',{jets:true}),
  study('port','Evening harbor','Tracking',{wake:true}),
  study('ice','Drift ice','Glide'),
  study('race','Sunset sprint','Chase',{wake:true}),
  study('tank','Dam break','Arc'),
  study('passage','Outer passage','Chase',{wake:true,sky:true}),
  study('tide','Black arch','Shoreline',{flow:true}),
  study('ballast','Ballast tank','Inspection',{flow:true}),
  study('airlift','Rotor wash','Flyby',{flow:true,wake:true,sky:true}),
  study('flood','Floodgate','Follow surge',{flow:true}),
  study('beacon','Storm watch','Fly around',{flow:true}),
  study('ford','River crossing','Track vehicle',{flow:true,wake:true}),
  study('flume','Impact flume','Downstream'),
  study('night','Living light','Alongside',{wake:true}),
  study('sail','Sea trial','Chase',{wake:true,flow:true}),
  study('coast','Breakwater Bay','On the sand'),
  study('flats','The turning tide','Along the bars'),
  study('cargo','Spilled cargo','Salvage run',{wake:true}),
  study('galleon','Running the gale','Wave chase',{sky:true,wake:true}),
] as const
export type StudyID=typeof studies[number]['id']
