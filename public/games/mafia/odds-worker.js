import { estimate } from './odds.js'

self.onmessage = ({data:key}) => {
  self.postMessage({key,odds:estimate(JSON.parse(key))})
}
