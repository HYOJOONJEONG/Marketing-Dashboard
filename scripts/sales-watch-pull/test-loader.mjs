import {registerHooks} from "node:module"
registerHooks({resolve(s,c,next){return next(s.startsWith("./sales-watch-") && c.parentURL?.includes("/lib/") && !s.endsWith(".ts")?s+".ts":s,c)}})
