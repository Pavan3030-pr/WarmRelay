.PHONY: build-ApiFunction
build-ApiFunction:
	mvn -B -ntp -U -DskipTests package org.apache.maven.plugins:maven-dependency-plugin:3.8.1:copy-dependencies -DincludeScope=runtime -DoutputDirectory="$(ARTIFACTS_DIR)/lib"
	cp -R target/classes/. "$(ARTIFACTS_DIR)/"
	rm -f "$(ARTIFACTS_DIR)"/relay/Demo*.class "$(ARTIFACTS_DIR)"/relay/Local*.class
	test -f "$(ARTIFACTS_DIR)/relay/Cloud.class"
	test -n "$$(find "$(ARTIFACTS_DIR)/lib" -name 'dynamodb-*.jar' -print -quit)"
