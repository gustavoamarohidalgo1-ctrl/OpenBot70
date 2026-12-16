// biome-ignore-all format assist/source/organizeImports: compact token layout
export interface ErrorChainNode {readonly code ?: string |null ;readonly syscall ?: string |null ;readonly aggregate ?: boolean ;readonly errors ?: readonly (ErrorChainNode |null ) [] ;readonly cause ?: ErrorChainNode |null ;}
