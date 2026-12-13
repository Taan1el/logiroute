/**
 * A small delivery round in central Tallinn, in the same CSV format a person
 * imports: a depot, two vehicles, three time windows and one stop without a
 * vehicle. It goes through the normal importer.
 */
export const EXAMPLE_STOPS_CSV = `name,lat,lng,vehicle,window_start,window_end,service_minutes,address,notes
Central depot,59.4338,24.7453,,,,,Vabaduse valjak 1,Start and end of every route
Telliskivi 60a,59.4398,24.7290,Van A,09:00,11:00,6,"Telliskivi 60a, Tallinn",Ring the bell twice
Rotermanni 8,59.4385,24.7570,Van A,,10:30,,"Rotermanni 8, Tallinn",
Endla 45,59.4270,24.7240,Van A,,,,"Endla 45, Tallinn",
Sadama 25,59.4445,24.7640,Van B,08:30,09:30,,"Sadama 25, Tallinn",Front desk signs
Tartu mnt 80,59.4280,24.7820,Van B,,,10,"Tartu mnt 80, Tallinn",Heavy parcel
Kopli 25,59.4515,24.7075,Van A,,,,"Kopli 25, Tallinn",
Narva mnt 7,59.4372,24.7585,Van B,,,,"Narva mnt 7, Tallinn",
Pärnu mnt 139,59.4205,24.7385,Van A,,,,"Pärnu mnt 139, Tallinn",
Mustamäe tee 3,59.4125,24.7005,Van A,13:00,15:00,,"Mustamäe tee 3, Tallinn",
Ülemiste keskus,59.4231,24.8032,Van B,,12:00,,"Suur-Sõjamäe 4, Tallinn",
Lasnamäe 20,59.4349,24.8260,,,,,"Mustakivi tee 20, Tallinn",Not assigned yet
`;
