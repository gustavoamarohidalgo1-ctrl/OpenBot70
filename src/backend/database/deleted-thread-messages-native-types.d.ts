// biome-ignore-all format assist/source/organizeImports: compact token layout
export type JsonValue = string |number |boolean |null |JsonValue [] |{[key : string ] : JsonValue } ;export type DeletedScrubMode = {kind : "deleted";messageId : string } |{kind : "message"} ;export type DeletedColumnStrings = {kind : "ok";values : string [] } |{kind : "badColumn"} ;
