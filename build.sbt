name := """banandamonium-api"""

version := "1.0-SNAPSHOT"

lazy val root = (project in file(".")).enablePlugins(PlayScala)

scalaVersion := "3.3.9"

// Target Java 17 bytecode so builds work regardless of the JDK used to compile
// and stay compatible with the JRE in the runtime image.
scalacOptions ++= Seq("-release", "17")
javacOptions ++= Seq("--release", "17")

libraryDependencies ++= Seq(
  guice,
  "org.mongodb.scala" %% "mongo-scala-driver" % "5.17.0",
  "org.scala-lang.modules" %% "scala-parser-combinators" % "2.5.0",
  "at.favre.lib" % "bcrypt" % "0.10.2",
  specs2 % Test
)
