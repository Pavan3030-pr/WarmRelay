#!/bin/sh
set -eu
mkdir -p target/check
java -m jdk.compiler/com.sun.tools.javac.Main -source 21 -target 21 -d target/check src/main/java/relay/Operations.java src/main/java/relay/Api.java src/main/java/relay/Planner.java src/main/java/relay/Weather.java src/main/java/relay/Local.java src/test/java/relay/Checks.java src/test/java/relay/ApiChecks.java
java -cp target/check relay.Checks
java -cp target/check relay.ApiChecks
