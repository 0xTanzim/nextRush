# fastify/benchmarks — Node.js Summary

- **Machine:** AWS EC2 `c8i.2xlarge` (`us-east-1`, single-machine co-located)
- **NextRush version:** `5.0.0-beta.3`
- **Tool / flags:** `autocannon -c 100 -p 10 -d 40`

```text
=== GET SUMMARY (ranked by req/s) ===
 1. node-http                    211052.8 req/s  p99=10ms  errs=0
 2. connect                      206640.0 req/s  p99=10ms  errs=0
 3. polka                        204758.4 req/s  p99=10ms  errs=0
 4. 0http                        199577.6 req/s  p99=10ms  errs=0
 5. restana                      196595.2 req/s  p99=10ms  errs=0
 6. srvx                         190128.0 req/s  p99=10ms  errs=0
 7. micro                        189280.0 req/s  p99=10ms  errs=0
 8. nextrush-class               184496.0 req/s  p99=11ms  errs=0
 9. nextrush                     183945.6 req/s  p99=11ms  errs=0
10. fastify                      181036.8 req/s  p99=11ms  errs=0
11. h3                           167152.0 req/s  p99=11ms  errs=0
12. connect-router               165468.8 req/s  p99=12ms  errs=0
13. hono                         164595.2 req/s  p99=11ms  errs=0
14. elysia                       164339.2 req/s  p99=12ms  errs=0
15. adonisjs                     152236.8 req/s  p99=12ms  errs=0
16. whatwg-node-server           131023.2 req/s  p99=13ms  errs=0
17. koa                          120384.0 req/s  p99=13ms  errs=0
18. restify                      108811.2 req/s  p99=14ms  errs=0
19. koa-router                   102726.4 req/s  p99=14ms  errs=0
20. express                       99790.4 req/s  p99=15ms  errs=0
21. hapi                          97508.8 req/s  p99=15ms  errs=0
22. microrouter                   89457.6 req/s  p99=16ms  errs=0
23. express-with-middlewares      77995.2 req/s  p99=19ms  errs=0
24. fastify-big-json              27492.4 req/s  p99=53ms  errs=0
25. trpc-router                   24183.6 req/s  p99=133ms  errs=0

=== POST SUMMARY (ranked by req/s) ===
 1. node-http                    119916.8 req/s  p99=16ms  errs=0
 2. nextrush-class               102771.2 req/s  p99=18ms  errs=0
 3. fastify                      102564.8 req/s  p99=18ms  errs=0
 4. nextrush                     101523.2 req/s  p99=19ms  errs=0
 5. h3                            96638.4 req/s  p99=19ms  errs=0
 6. hono                          89851.2 req/s  p99=20ms  errs=0
 7. restify                       66428.0 req/s  p99=27ms  errs=0
 8. koa                           64508.4 req/s  p99=27ms  errs=0
 9. express                       62654.4 req/s  p99=28ms  errs=0
10. hapi                          39907.2 req/s  p99=54ms  errs=0
```
