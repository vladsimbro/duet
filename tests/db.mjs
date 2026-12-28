import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'

// Only the D1 and R2 calls used by Duet. No network or disk writes.
export function createEnv(){
  const db=new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../server/0000_rooms.sql',import.meta.url),'utf8'))
  const DB={
    prepare(sql){
      const stmt=db.prepare(sql)
      return {
        bind(...args){
          return {
            first:()=>stmt.get(...args)??null,
            all:()=>({results:stmt.all(...args)}),
            run:()=>({meta:stmt.run(...args)})
          }
        }
      }
    },
    batch(statements){
      db.exec('BEGIN')
      try{
        const results=statements.map(stmt=>stmt.run())
        db.exec('COMMIT')
        return results
      }catch(error){
        db.exec('ROLLBACK')
        throw error
      }
    }
  }
  const files=new Map()
  const BUCKET={
    async put(key,body,{customMetadata}){
      files.set(key,{key,body,customMetadata,uploaded:new Date()})
    },
    async get(key){return files.get(key)??null},
    async list({prefix,limit}){
      return {objects:[...files.values()].filter(o=>o.key.startsWith(prefix)).slice(0,limit)}
    },
    async delete(keys){for(const key of keys)files.delete(key)}
  }
  return {DB,BUCKET,close(){files.clear();db.close()}}
}
