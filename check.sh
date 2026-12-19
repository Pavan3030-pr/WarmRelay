#!/bin/sh
set -eu
mkdir -p target/check
java -m jdk.compiler/com.sun.tools.javac.Main -source 21 -target 21 -d target/check src/main/java/relay/Operations.java src/main/java/relay/Api.java src/main/java/relay/Planner.java src/main/java/relay/Weather.java src/main/java/relay/Local.java src/test/java/relay/Checks.java src/test/java/relay/ApiChecks.java src/test/java/relay/PlanningChecks.java src/test/java/relay/InventoryChecks.java src/main/java/relay/Demo.java src/test/java/relay/LoadChecks.java src/test/java/relay/DemoChecks.java src/test/java/relay/FuzzChecks.java
java -cp target/check relay.Checks
java -cp target/check relay.ApiChecks
java -cp target/check relay.PlanningChecks
java -cp target/check relay.InventoryChecks
java -cp target/check relay.LoadChecks
java -cp target/check relay.DemoChecks
java -cp target/check relay.FuzzChecks
