package model

import play.api.libs.json.{Format, Json}

/** Request body for POST /users */
case class RegistrationRequest(name: String, password: String)

object RegistrationRequest {
  implicit val format: Format[RegistrationRequest] = Json.format[RegistrationRequest]
}

/** Request body for POST /users/login */
case class LoginRequest(userName: String, password: String)

object LoginRequest {
  implicit val format: Format[LoginRequest] = Json.format[LoginRequest]
}
