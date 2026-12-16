// biome-ignore-all format assist/source/organizeImports: compact token layout
export type AtomicFileRequest = |{op : "writeAtomic";path : string ;contentUtf8 : string ;createDirectory : boolean } |{op : "writeAtomic";path : string ;contentHex : string ;createDirectory : boolean } |{op : "readHeld";path : string } |{op : "setAsideDamaged";path : string ;stampMs : number } ;
